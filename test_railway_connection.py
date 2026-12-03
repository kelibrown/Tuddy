from DatabaseManager import DatabaseManager
print ("Attempting to connect to Railway...", flush=True)
try:
    db= DatabaseManager()
    print ("Success! Connected to MSQL.", flush=True)
    db.close_connection()
    print("Connection closed succesfully.")
except Exception as error:
    print ("Connection failed.")
    print(type(error). __name__)
    print(error)