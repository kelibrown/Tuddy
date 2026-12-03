
import os # give access to system's operating system
import re
import mysql.connector # allows us to access the externaL data base
from dotenv import load_dotenv # api and configurations (database user, pass, name)

# create a class called create_record, read_record, update_record, delete_record, and get_related_records()
# changed from camel case to snake case

load_dotenv() # load in api


class DatabaseManager:

    def __init__(self):
        #initialize databasemanager object
        self._database_name = os.getenv("DB_NAME") # pulled from env file
        self._connection_status = False # connection initially starts @ false
        self._connection_string = os.getenv("DB_HOST")

        # establish connection between python and mysql
        self._connection = mysql.connector.connect(
            host=os.getenv("DB_HOST"),
            port=int(os.getenv("DB_PORT", "3306")),
            user=os.getenv("DB_USER"),
            password=os.getenv("DB_PASSWORD"),
            database=self._database_name,
            connection_timeout=10
        )

        self._connection_status = self._connection.is_connected()

    # checks whether a database connection is active
    def _check_connection(self):
        if not self._connection.is_connected():
            raise ConnectionError("Database connection is not active.")

    # validate table and column names before using them in SQL
    def _validate_identifier(self, identifier):
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", identifier):
            raise ValueError("Invalid SQL identifier.")

    # CREATE: insert a new record
    def create_record(self, table: str, data: dict) -> int:
        self._check_connection()
        self._validate_identifier(table)

        columns = list(data.keys())

        for column in columns:
            self._validate_identifier(column)

        column_names = ", ".join(columns)
        placeholders = ", ".join(["%s"] * len(columns))

        query = (
            f"INSERT INTO {table} ({column_names}) "
            f"VALUES ({placeholders})"
        )

        cursor = self._connection.cursor()

        try:
            cursor.execute(query, tuple(data.values()))
            self._connection.commit()
            return cursor.lastrowid
        finally:
            cursor.close()

    # READ: retrieve a record using its ID
    def read_record(self, table: str, record_id: int):
        self._check_connection()
        self._validate_identifier(table)

        query = f"SELECT * FROM {table} WHERE id = %s"

        cursor = self._connection.cursor(dictionary=True)

        try:
            cursor.execute(query, (record_id,))
            return cursor.fetchone()
        finally:
            cursor.close()

    # UPDATE: modify an existing record
    def update_record(self, table: str, record_id: int, data: dict) -> bool:
        self._check_connection()
        self._validate_identifier(table)

        columns = list(data.keys())

        for column in columns:
            self._validate_identifier(column)

        assignments = ", ".join(
            [f"{column} = %s" for column in columns]
        )

        query = f"UPDATE {table} SET {assignments} WHERE id = %s"

        cursor = self._connection.cursor()

        try:
            cursor.execute(query, tuple(data.values()) + (record_id,))
            self._connection.commit()
            return cursor.rowcount > 0
        finally:
            cursor.close()

    # DELETE: remove a record using its ID
    def delete_record(self, table: str, record_id: int) -> bool:
        self._check_connection()
        self._validate_identifier(table)

        query = f"DELETE FROM {table} WHERE id = %s"

        cursor = self._connection.cursor()

        try:
            cursor.execute(query, (record_id,))
            self._connection.commit()
            return cursor.rowcount > 0
        finally:
            cursor.close()

    # retrieve records from tables that reference the specified record
    def get_related_records(self, table: str, record_id: int) -> list:
        self._check_connection()
        self._validate_identifier(table)

        cursor = self._connection.cursor(dictionary=True)

        try:
            query = """
                SELECT TABLE_NAME, COLUMN_NAME
                FROM information_schema.KEY_COLUMN_USAGE
                WHERE REFERENCED_TABLE_SCHEMA = %s
                AND REFERENCED_TABLE_NAME = %s
                AND REFERENCED_COLUMN_NAME = 'id'
            """

            cursor.execute(query, (self._database_name, table))
            relationships = cursor.fetchall()

            related_records = []

            for relationship in relationships:
                related_table = relationship["TABLE_NAME"]
                foreign_key = relationship["COLUMN_NAME"]

                self._validate_identifier(related_table)
                self._validate_identifier(foreign_key)

                related_query = (
                    f"SELECT * FROM {related_table} "
                    f"WHERE {foreign_key} = %s"
                )

                cursor.execute(related_query, (record_id,))
                related_records.extend(cursor.fetchall())

            return related_records
        finally:
            cursor.close()

    # find a student account using their email
    def get_user_by_email(self, email: str):
        self._check_connection()

        cursor = self._connection.cursor(dictionary=True)

        try:
            cursor.execute(
                "SELECT * FROM users WHERE email = %s",
                (email.strip().lower(),)
            )
            return cursor.fetchone()
        finally:
            cursor.close()

    # find a student account using their UUID
    def get_user_by_uuid(self, user_uuid: str):
        self._check_connection()

        cursor = self._connection.cursor(dictionary=True)

        try:
            cursor.execute(
                "SELECT * FROM users WHERE user_uuid = %s",
                (user_uuid,)
            )
            return cursor.fetchone()
        finally:
            cursor.close()

    # check whether an authentication token has been revoked
    def is_token_revoked(self, token_id: str) -> bool:
        self._check_connection()

        cursor = self._connection.cursor()

        try:
            cursor.execute(
                "SELECT id FROM revoked_tokens WHERE token_id = %s",
                (token_id,)
            )
            return cursor.fetchone() is not None
        finally:
            cursor.close()

    # close the database connection
    def close_connection(self):
        if self._connection.is_connected():
            self._connection.close()

        self._connection_status = False
