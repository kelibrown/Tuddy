"""Validate and extract text from a trusted local upload or stored file."""

import argparse
from io import BytesIO
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
from threading import Lock
from zipfile import BadZipFile, ZipFile

from Document import Document, ProcessingStatus


class DocumentValidationError(ValueError):
    """The upload does not meet Tuddy's input limits."""


class DocumentExtractionError(RuntimeError):
    """Tuddy could not read the validated upload."""


_FORMATS = ("txt", "pdf", "docx", "pptx", "jpg", "jpeg", "png", "heic", "heif")
_MAX_PDF_PAGES = 100
_MAX_SCANNED_PAGES = 10
_MAX_IMAGE_PIXELS = 25_000_000
_MAX_TEXT = 300_000
_MAX_CONTEXT = 12_000
_PDFIUM_LOCK = Lock()


class DocumentProcessor:
    def __init__(self, maxFileSizeBytes: int = 10_000_000, *, fileStorageManager=None):
        if type(maxFileSizeBytes) is not int or maxFileSizeBytes <= 0:
            raise ValueError("The file size limit must be a positive integer.")
        self.allowedFormats = _FORMATS
        self.maxFileSizeBytes = maxFileSizeBytes
        self.fileStorageManager = fileStorageManager

    @property
    def supportedFormats(self):
        return self.allowedFormats

    @property
    def maxFileSizeLimits(self):
        return self.maxFileSizeBytes

    def validateFormat(self, fileType: str) -> bool:
        return fileType.lower().lstrip(".") in self.allowedFormats

    def validateFile(self, file, *, fileName=None) -> bool:
        """Check file type, signature, and size. Text may still be unreadable."""
        try:
            self._validated_upload(file, fileName)
            return True
        except (DocumentValidationError, DocumentExtractionError):
            return False

    def extractText(self, file, *, fileName=None) -> str:
        """Return cleaned text; raise a readable error if extraction fails."""
        _, kind, data = self._validated_upload(file, fileName)
        return self._extract(kind, data)

    def processDocument(self, file, document: Document | None = None, *, fileName=None) -> Document:
        """Process a file and return its Document; update a supplied record in place."""
        name = self._name(file, fileName if fileName is not None else (document.fileName if document else None))
        if document is None:
            key = os.fsdecode(file) if isinstance(file, (str, os.PathLike)) else ""
            document = Document(name, storageKey=key)
        document.fileName = name
        document.fileType = Path(name).suffix.lower().lstrip(".")
        document.sizeBytes = 0
        document.extractedText = None
        document.updateStatus(ProcessingStatus.VALIDATING)
        try:
            _, kind, data = self._validated_upload(file, name)
            document.sizeBytes = len(data)
            document.updateStatus(ProcessingStatus.PROCESSING)
            document.setExtractedText(self._extract(kind, data))
        except DocumentValidationError:
            document.updateStatus(ProcessingStatus.REJECTED)
            raise
        except DocumentExtractionError:
            document.updateStatus(ProcessingStatus.FAILED)
            raise
        document.updateStatus(ProcessingStatus.COMPLETED)
        return document

    def processUploadedDocument(self, doc: Document, file=None) -> Document:
        """Process a Document from a supplied file or its FileStorageManager."""
        if file is None:
            if not doc.storageKey:
                doc.extractedText = None
                doc.updateStatus(ProcessingStatus.FAILED)
                raise DocumentExtractionError("This document has no stored file.")
            try:
                if self.fileStorageManager is None:
                    file = doc.storageKey
                else:
                    reader = getattr(self.fileStorageManager, "readFile", None)
                    if not callable(reader):
                        reader = self.fileStorageManager.retrieveFile
                    file = reader(doc.storageKey)
            except Exception as error:
                doc.extractedText = None
                doc.updateStatus(ProcessingStatus.FAILED)
                raise DocumentExtractionError("Could not read this document from file storage.") from error
            close = getattr(file, "close", None)
            if callable(close) and self.fileStorageManager is not None:
                try:
                    return self.processDocument(file, doc)
                finally:
                    close()
        return self.processDocument(file, doc)

    def getStudyContent(self, query: str, docs: list[Document]) -> str:
        """Return source-labelled excerpts from completed documents for the tutor."""
        words = self._keywords(query)
        chunks = []
        for doc in docs:
            if doc.processingStatus != ProcessingStatus.COMPLETED or not doc.getExtractedText():
                continue
            body = doc.getExtractedText()
            for offset in range(0, len(body), 1500):
                chunk = body[offset:offset + 1650].strip()
                if chunk:
                    score = len(words & self._keywords(chunk))
                    chunks.append((score, doc.fileName, chunk))
        chunks.sort(key=lambda item: item[0], reverse=True)
        result = []
        remaining = _MAX_CONTEXT
        for _, name, chunk in chunks:
            label = f"[Source: {name}]\n"
            if remaining <= len(label):
                break
            piece = (label + chunk)[:remaining]
            result.append(piece)
            remaining -= len(piece) + 2
        return "\n\n".join(result)

    @staticmethod
    def _keywords(text: str) -> set[str]:
        stop_words = {"what", "where", "when", "which", "with", "from", "that", "this", "about", "explain", "how", "the", "and", "for"}
        return set(re.findall(r"\b[^\W\d_]{3,}\b", text.casefold())) - stop_words

    @staticmethod
    def _name(file, fileName) -> str:
        if fileName is None:
            fileName = os.fsdecode(file) if isinstance(file, (str, os.PathLike)) else getattr(file, "name", None)
        if not isinstance(fileName, str):
            return "upload"
        name = PurePosixPath(fileName.replace("\\", "/")).name
        return name.strip() or "upload"

    def _validated_upload(self, file, fileName):
        name = self._name(file, fileName)
        kind = Path(name).suffix.lower().lstrip(".")
        if not self.validateFormat(kind):
            raise DocumentValidationError("Choose a TXT, PDF, DOCX, PPTX, JPEG, PNG, HEIC, or HEIF file.")
        try:
            if isinstance(file, (str, os.PathLike)):
                path = Path(file)
                if not path.is_file():
                    raise OSError("Not a regular file")
                if path.stat().st_size > self.maxFileSizeBytes:
                    raise DocumentValidationError(f"Files must be at most {self.maxFileSizeBytes:,} bytes.")
                with path.open("rb") as source:
                    data = source.read(self.maxFileSizeBytes + 1)
            elif isinstance(file, (bytes, bytearray)):
                data = file[:self.maxFileSizeBytes + 1]
            else:
                position = file.tell() if getattr(file, "seekable", lambda: False)() else None
                try:
                    if position is not None:
                        file.seek(0)
                    data = file.read(self.maxFileSizeBytes + 1)
                finally:
                    if position is not None:
                        file.seek(position)
        except (OSError, ValueError, TypeError, AttributeError) as error:
            if isinstance(error, DocumentValidationError):
                raise
            raise DocumentExtractionError("Could not open the uploaded file.") from error
        if not isinstance(data, (bytes, bytearray)):
            raise DocumentExtractionError("Open the uploaded file in binary mode.")
        if len(data) > self.maxFileSizeBytes:
            raise DocumentValidationError(f"Files must be at most {self.maxFileSizeBytes:,} bytes.")
        if not data:
            raise DocumentExtractionError("The file is empty.")
        data = bytes(data)
        headers = {
            "pdf": data[:1024].lstrip().startswith(b"%PDF-"),
            "docx": data.startswith(b"PK\x03\x04"),
            "pptx": data.startswith(b"PK\x03\x04"),
            "jpg": data.startswith(b"\xff\xd8\xff"),
            "jpeg": data.startswith(b"\xff\xd8\xff"),
            "png": data.startswith(b"\x89PNG\r\n\x1a\n"),
            "heic": data[4:8] == b"ftyp",
            "heif": data[4:8] == b"ftyp",
            "txt": b"\0" not in data or data.startswith((b"\xff\xfe", b"\xfe\xff")),
        }
        if not headers[kind]:
            raise DocumentExtractionError("The file is damaged or doesn't match its extension.")
        if kind in ("docx", "pptx"):
            self._check_office_archive(data, kind)
        return name, kind, data

    @staticmethod
    def _check_office_archive(data: bytes, kind: str) -> None:
        core = "word/document.xml" if kind == "docx" else "ppt/presentation.xml"
        try:
            with ZipFile(BytesIO(data)) as archive:
                entries = archive.infolist()
                if len(entries) > 2500 or sum(e.file_size for e in entries) > 100_000_000:
                    raise DocumentValidationError("The Office file expands beyond Tuddy's size limit.")
                if any(e.flag_bits & 1 for e in entries):
                    raise DocumentValidationError("Choose an Office file without password protection.")
                if core not in archive.namelist():
                    raise DocumentExtractionError("The file does not contain a valid Office document.")
        except BadZipFile as error:
            raise DocumentExtractionError("The Office file is damaged.") from error

    def _extract(self, kind: str, data: bytes) -> str:
        try:
            if kind == "txt":
                text = data.decode("utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")
            elif kind == "pdf":
                text = self._pdf_text(data)
            elif kind == "docx":
                text = self._word_text(data)
            elif kind == "pptx":
                text = self._slide_text(data)
            else:
                text = self.runOCREngine(BytesIO(data), kind=kind)
        except DocumentExtractionError:
            raise
        except ImportError as error:
            raise DocumentExtractionError("Install the packages in requirements-documents.txt first.") from error
        except UnicodeDecodeError as error:
            raise DocumentExtractionError("Save the text file as UTF-8 or UTF-16 and try again.") from error
        except Exception as error:
            raise DocumentExtractionError("The file could not be read. Check that it is valid and isn't password-protected.") from error
        text = self.cleanExtractedText(text)
        if not text:
            raise DocumentExtractionError("No readable study text was found in this file.")
        if len(text) > _MAX_TEXT:
            raise DocumentExtractionError("There's too much text in this file. Split it into smaller documents.")
        return text

    @staticmethod
    def cleanExtractedText(rawText: str) -> str:
        text = rawText.replace("\r\n", "\n").replace("\r", "\n").replace("\x0c", "\n")
        text = "".join(c for c in text if c.isprintable() or c in "\n\t")
        text = "\n".join(line.rstrip() for line in text.split("\n"))
        return re.sub(r"\n{3,}", "\n\n", text).strip()

    def _pdf_text(self, data: bytes) -> str:
        import pypdfium2 as pdfium

        pieces = []
        scanned = chars = 0
        # PDFium calls are serialized; its native API isn't thread safe.
        with _PDFIUM_LOCK, pdfium.PdfDocument(data) as pdf:
            if len(pdf) > _MAX_PDF_PAGES:
                raise DocumentExtractionError(f"Split PDFs longer than {_MAX_PDF_PAGES} pages before uploading.")
            for index in range(len(pdf)):
                page = pdf[index]
                try:
                    text_page = page.get_textpage()
                    try:
                        text = text_page.get_text_bounded()
                    finally:
                        text_page.close()
                    if not text.strip():
                        scanned += 1
                        if scanned > _MAX_SCANNED_PAGES:
                            raise DocumentExtractionError("Split PDFs with more than 10 scanned pages before uploading.")
                        width, height = page.get_size()
                        if width <= 0 or height <= 0:
                            continue
                        scale = min(2.5, 3500 / max(width, height))
                        bitmap = page.render(scale=scale)
                        try:
                            text = self._ocr_image(bitmap.to_pil())
                        finally:
                            bitmap.close()
                    chars += len(text)
                    if chars > _MAX_TEXT:
                        raise DocumentExtractionError("There's too much text in this file. Split it into smaller documents.")
                    pieces.append(text)
                finally:
                    page.close()
        return "\n\n".join(pieces)

    @staticmethod
    def _word_text(data: bytes) -> str:
        from docx import Document as WordDocument
        from docx.table import Table

        pieces = []
        for item in WordDocument(BytesIO(data)).iter_inner_content():
            if isinstance(item, Table):
                pieces.extend("\t".join(cell.text for cell in row.cells) for row in item.rows)
            else:
                pieces.append(item.text)
        return "\n".join(pieces)

    @staticmethod
    def _slide_text(data: bytes) -> str:
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE

        def shape_text(shapes):
            for shape in shapes:
                if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                    yield from shape_text(shape.shapes)
                elif shape.has_text_frame:
                    yield shape.text_frame.text
                elif shape.has_table:
                    for row in shape.table.rows:
                        yield "\t".join(cell.text for cell in row.cells)

        presentation = Presentation(BytesIO(data))
        return "\n\n".join("\n".join(shape_text(slide.shapes)) for slide in presentation.slides)

    def runOCREngine(self, fileStream, *, kind=None) -> str:
        from PIL import Image, ImageOps

        if kind in ("heic", "heif", None):
            from pillow_heif import register_heif_opener
            register_heif_opener()
        with Image.open(fileStream) as image:
            if image.width * image.height > _MAX_IMAGE_PIXELS:
                raise DocumentExtractionError("Choose an image no larger than 25 megapixels.")
            return self._ocr_image(ImageOps.exif_transpose(image))

    @staticmethod
    def _ocr_image(image) -> str:
        executable = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract")
        if not executable and os.name == "nt":
            for variable in ("ProgramFiles", "ProgramFiles(x86)"):
                parent = os.environ.get(variable)
                candidate = Path(parent) / "Tesseract-OCR" / "tesseract.exe" if parent else None
                if candidate is not None and candidate.is_file():
                    executable = str(candidate)
                    break
        if not executable:
            raise DocumentExtractionError("Install Tesseract OCR with English data to read photos and scanned PDFs.")
        image_bytes = BytesIO()
        image.convert("RGB").save(image_bytes, format="PNG")
        try:
            result = subprocess.run(
                [executable, "stdin", "stdout", "-l", "eng"],
                input=image_bytes.getvalue(), capture_output=True, timeout=20, check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired as error:
            raise DocumentExtractionError("Image recognition timed out. Try a smaller, clearer image.") from error
        except (subprocess.CalledProcessError, OSError) as error:
            raise DocumentExtractionError("Tesseract could not read this image. Check that English OCR data is installed.") from error
        return result.stdout.decode("utf-8", errors="replace")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract study text from a file without starting Tuddy.")
    parser.add_argument("file", type=Path, help="Local file to read")
    args = parser.parse_args()
    try:
        document = DocumentProcessor().processDocument(args.file)
    except (DocumentValidationError, DocumentExtractionError) as error:
        parser.exit(1, f"Could not process the file: {error}\n")
    print(f"{document.fileName}: {document.processingStatus.value}\n")
    print(document.getExtractedText())
