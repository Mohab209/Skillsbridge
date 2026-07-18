import requests
import os

BASE = os.getenv("API_BASE", "http://localhost:5000/api")

def test_root():
    r = requests.get(BASE)
    assert r.status_code == 200

if __name__ == '__main__':
    test_root()
    print("Smoke OK")
