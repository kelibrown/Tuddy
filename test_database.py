# test to validate connection to database works

from DatabaseManager import DatabaseManager

database = DatabaseManager()

print("Database connected:", database._connection_status)

database.close_connection()