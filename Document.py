"""Document metadata and extracted study text. No file or database I/O."""

from enum import Enum
from pathlib import PurePath
from uuid import UUID, uuid4


class ProcessingStatus(str, Enum):
    PENDING = "PENDING"
    VALIDATING = "VALIDATING"
    PROCESSING = "PROCESSING"
    COMPLETED = "COMPLETED"
    REJECTED = "REJECTED"
    FAILED = "FAILED"


class Document:
    """A file owned by a user, tracked separately from its stored bytes."""

    def __init__(
        self,
        fileName: str,
        extractedText: str | None = None,
        fileType: str = "",
        fileSizeInBytes: int = 0,
        fileStorageUrl: str = "",
        processingStatus: ProcessingStatus | str = ProcessingStatus.PENDING,
        userID: UUID | str | None = None,
        documentID: UUID | str | None = None,
        *,
        documentId: UUID | str | None = None,
        sizeBytes: int | None = None,
        storageKey: str | None = None,
    ) -> None:
        if not isinstance(fileName, str) or not fileName.strip():
            raise ValueError("A document needs a file name.")
        self.documentId = str(documentId if documentId is not None else documentID or uuid4())
        self.userID = userID
        self.fileName = fileName
        self.fileType = (fileType or PurePath(fileName).suffix).lower().lstrip(".")
        self.sizeBytes = fileSizeInBytes if sizeBytes is None else sizeBytes
        self.storageKey = fileStorageUrl if storageKey is None else storageKey
        self.updateStatus(processingStatus)
        self.extractedText: str | None = None
        if extractedText is not None:
            self.setExtractedText(extractedText)

    @property
    def sizeBytes(self) -> int:
        return self._sizeBytes

    @sizeBytes.setter
    def sizeBytes(self, size: int) -> None:
        if type(size) is not int or size < 0:
            raise ValueError("File size must be a nonnegative integer.")
        self._sizeBytes = size

    # Names kept for callers using the earlier methods sheet.
    @property
    def documentID(self) -> str:
        return self.documentId

    @documentID.setter
    def documentID(self, value: UUID | str) -> None:
        self.documentId = str(value)

    @property
    def fileSizeInBytes(self) -> int:
        return self.sizeBytes

    @fileSizeInBytes.setter
    def fileSizeInBytes(self, value: int) -> None:
        self.sizeBytes = value

    @property
    def fileStorageUrl(self) -> str:
        return self.storageKey

    @fileStorageUrl.setter
    def fileStorageUrl(self, value: str) -> None:
        self.storageKey = value

    @property
    def processingStatus(self) -> ProcessingStatus:
        return self._processingStatus

    @processingStatus.setter
    def processingStatus(self, status: ProcessingStatus | str) -> None:
        self._processingStatus = ProcessingStatus(status.strip().upper())

    def updateStatus(self, newStatus: ProcessingStatus | str) -> None:
        self.processingStatus = newStatus

    def setProcessingStatus(self, status: ProcessingStatus | str) -> None:
        self.updateStatus(status)

    def setExtractedText(self, text: str) -> None:
        if not isinstance(text, str):
            raise TypeError("Extracted text must be a string.")
        self.extractedText = text

    def getExtractedText(self) -> str | None:
        return self.extractedText

    def getMetadata(self) -> dict:
        """Return the original methods sheet's JSON-compatible metadata keys."""
        return {
            "documentID": self.documentId,
            "userID": str(self.userID) if self.userID is not None else None,
            "fileName": self.fileName,
            "fileType": self.fileType,
            "fileSizeInBytes": self.sizeBytes,
            "processingStatus": self.processingStatus.value,
            "fileStorageUrl": self.storageKey,
        }
