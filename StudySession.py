from datetime import datetime
from typing import List, Optional
from uuid import UUID, uuid4
from Document import Document
from ChatSession import ChatSession
from User import User

class StudySession:

    def __init__(
        self,
        currentUser: UUID,
        sessionID: Optional[UUID] = None
    ):
        # Private properties
        self.__studySessionID: int = 0
        self.__studyActivities: List[str] = []

        # Public properties
        self.currentUser: UUID = User
        self.sessionID: UUID = (
            sessionID if sessionID is not None else uuid4()
        )

        # Session tracking
        self.__startTime: Optional[datetime] = None
        self.__endTime: Optional[datetime] = None

        # Associated objects
        self.__document: Optional["Document"] = None
        self.__chatSession: Optional["ChatSession"] = None

    def startSession(self) -> None:
        if self.__startTime is None:
            self.__startTime = datetime.now()
            self.__endTime = None

    def endSession(self) -> None:
        if self.__startTime is not None:
            self.__endTime = datetime.now()

    def calculateDuration(self) -> int:
        if self.__startTime is None:
            return 0

        endTime = self.__endTime or datetime.now()

        duration = endTime - self.__startTime

        # Return duration in seconds
        return int(duration.total_seconds())

    def addStudyActivity(self, activity: str) -> None:
        if activity.strip():
            self.__studyActivities.append(activity)

    def associateDocument(self, document: "Document") -> None:
        self.__document = document

    def associateChatSession(self, chatSession: "ChatSession") -> None:
        self.__chatSession = chatSession

    def getSessionDetails(self) -> str:
        details = [
            f"Study Session ID: {self.__studySessionID}",
            f"Session UUID: {self.sessionID}",
            f"User ID: {self.currentUser}",
            f"Duration: {self.calculateDuration()} seconds",
            f"Activities: {self.__studyActivities}"
        ]

        if self.__document is not None:
            details.append(
                f"Document: {self.__document.fileName}"
            )

        if self.__chatSession is not None:
            details.append("Chat Session: Associated")

        return "\n".join(details)
