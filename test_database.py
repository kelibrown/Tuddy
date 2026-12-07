# test to validate connection to database works

from DatabaseManager import DatabaseManager

db = DatabaseManager()

print("Database connected:", db._connection.is_connected())

db.close_connection()

"""
from dotenv import load_dotenv
import os

load_dotenv(override=True)

print("Host:", os.getenv("DB_HOST"))
print("Port:", os.getenv("DB_PORT"))
print("User:", os.getenv("DB_USER"))
print("Database:", os.getenv("DB_NAME"))
print("Password loaded:", bool(os.getenv("DB_PASSWORD")))

"""