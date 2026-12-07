from typing import List, Optional
from uuid import UUID, uuid4
from datetime import datetime

from Document import Document


class StudyMaterial:

    def __init__(
        self,
        document_id: UUID,
        user_id: UUID,
        content: str = "",
        material_type: str = "summary",
        material_id: Optional[UUID] = None,
        creation_date: Optional[datetime] = None
    ):

        # Public properties
        self.documentID: UUID = document_id
        self.userID: UUID = user_id

        # Additional material information
        self.materialID: UUID = material_id or uuid4()
        self.materialType: str = material_type
        self.creationDate: datetime = creation_date or datetime.now()

        # Private properties
        self.__answerKey: List[str] = []
        self.__content: str = content

        # Associated Document
        self.__document: Optional[Document] = None

    # PRIVATE METHODS

    def __createMaterial(self) -> None:
        self.__content = self.__content.strip()

    def __setAnswerKey(self, answers: List[str]) -> List[str]:
        self.__answerKey = answers.copy()
        return self.__answerKey

    # PUBLIC METHODS

    def associateUser(self, user) -> None:
        self.userID = user.userID

    def getDocument(self, documentID: UUID) -> Optional[Document]:
        if self.__document is not None:
            if str(self.__document.documentID) == str(documentID):
                return self.__document

        return None

    def associateDocument(self, document: Document) -> None:
        self.__document = document
        self.documentID = document.documentID

    # Supporting methods for the application and DatabaseManager

    def getContent(self) -> str:
        return self.__content

    def getAnswerKey(self) -> List[str]:
        return self.__answerKey.copy()

    def save(self, database_manager) -> bool:
        self.__createMaterial()
        return database_manager.save_study_material(self)

    def loadAnswerKey(self, answers: List[str]) -> None:
        self.__setAnswerKey(answers)
