# students currently will be only able to access the files they've uploaded onto their account via the same device they initially used



import shutil
import uuid
from pathlib import Path


class FileStorageManager:

    def __init__(
        self,
        storage_location="uploaded_files",
        supported_file_types=None,
        maximum_file_size=10 * 1024 * 1024
    ):
        # define where uploaded files will be stored on the local computer.
        self._storage_location = Path(storage_location)

        # define the file extensions that Tuddy accepts
        self._supported_file_types = supported_file_types or [
            ".pdf", ".docx", ".txt"
        ]

        # set the maximum allowed file size in bytes (10 MB by default).
        self._maximum_file_size = maximum_file_size

        # create the storage directory if it does not already exist.
        self._storage_location.mkdir(parents=True, exist_ok=True)

    def store_file(self, file_stream):
        # check that the uploaded file meets Tuddy's file requirements.
        if not self.validate_file(file_stream):
            raise ValueError("File is invalid or unsupported.")

        file_path = Path(file_stream)

        # egnerate a unique name to prevent files from overwriting each other.
        storage_path = self._generate_storage_path(file_path)

        # combine the storage directory with the generated filename.
        destination = self._storage_location / storage_path

        # copy the uploaded file into Tuddy's local storage directory.
        shutil.copy2(file_path, destination)

        # return the path so it can be saved in the documents database table.
        return str(destination)

    def retrieve_file(self, storage_path):
        # resolve the requested path to verify that it belongs to our storage directory.
        file_path = Path(storage_path).resolve()

        if not self._is_valid_storage_path(file_path):
            raise PermissionError("Invalid storage path.")

        # check that the requested file actually exists.
        if not file_path.is_file():
            raise FileNotFoundError("File does not exist.")

        # return the file path so another class can access the document.
        return file_path

    def delete_file(self, storage_path):
        # Resolve the path before attempting to delete anything.
        file_path = Path(storage_path).resolve()

        # Prevent deletion of files outside Tuddy's storage directory.
        if not self._is_valid_storage_path(file_path):
            return False

        # Return False if the requested file cannot be found.
        if not file_path.is_file():
            return False

        # Delete the stored file.
        file_path.unlink()

        return True

    def validate_file(self, file_stream):
        # convert the supplied file path into a Path object.
        file_path = Path(file_stream)

        # make sure the uploaded file exists and is a regular file.
        if not file_path.is_file():
            return False

        # check whether the file extension is supported.
        file_extension = file_path.suffix.lower()

        if file_extension not in self._supported_file_types:
            return False

        # check whether the file exceeds the maximum permitted size.
        if file_path.stat().st_size > self._maximum_file_size:
            return False

        return True

    def check_file_access(self, user, document):
        # retrieve the IDs of the user and the document's owner.
        user_id = getattr(user, "id", None)
        document_user_id = getattr(document, "user_id", None)

        # a user must be associated with the document to access it.
        if user_id is None or document_user_id is None:
            return False

        if user_id != document_user_id:
            return False

        # retrieve the document's stored file path.
        storage_path = getattr(document, "storage_path", None)

        if not storage_path:
            return False

        # confirm that the stored file still exists and is accessible.
        try:
            self.retrieve_file(storage_path)
            return True

        except (FileNotFoundError, PermissionError):
            return False

    def _generate_storage_path(self, file):
        # generate a unique filename while preserving the original extension.
        unique_name = f"{uuid.uuid4()}{file.suffix.lower()}"

        return unique_name

    def _is_valid_storage_path(self, file_path):
        # ensure that the requested path stays inside Tuddy's storage directory.
        try:
            file_path.relative_to(self._storage_location.resolve())
            return True

        except ValueError:
            return False
