"""Windows pairing tests never read the user's real pairing directory."""
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch

from desktop import pairing


class PairingTests(unittest.TestCase):
    def setUp(self):
        local = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {"LOCALAPPDATA": str(local)}))
        self.path = local / "StudyStudioDistribution" / "pairing.dpapi"
        self.path.parent.mkdir()
        self.code = "".join(secrets.choice("0123456789ABCDEFGHJKMNPQRSTVWXYZ") for _ in range(26))

    def test_no_plaintext_fallback_or_invalid_codes(self):
        self.assertIsNone(pairing.read_pairing())
        self.path.write_bytes(self.code.encode())
        self.assertIsNone(pairing.read_pairing())
        for invalid in (None, b"", b"I" * 26, b"A" * 27, b"A" * 25, b"\x80" * 26, b"A" * 26 + b"\n"):
            with patch.object(pairing, "_unprotect", return_value=invalid):
                self.assertIsNone(pairing.read_pairing())
        self.path.write_bytes(b"X" * 16385)
        with patch.object(pairing, "_unprotect") as read:
            self.assertIsNone(pairing.read_pairing())
            read.assert_not_called()

    def test_fixed_path_and_exact_alphabet(self):
        self.path.write_bytes(b"protected data")
        with patch.object(pairing, "_unprotect", return_value=self.code.encode()) as read:
            self.assertEqual(pairing.read_pairing(), self.code)
            read.assert_called_once_with(b"protected data")
        with patch.dict(os.environ, {"LOCALAPPDATA": ""}):
            self.assertIsNone(pairing.read_pairing())

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI")
    def test_temporary_current_user_round_trip(self):
        crypt = ctypes.WinDLL("Crypt32.dll", use_last_error=True)
        kernel = ctypes.WinDLL("Kernel32.dll", use_last_error=True)
        blob = pairing._Blob
        crypt.CryptProtectData.argtypes = [ctypes.POINTER(blob), wintypes.LPCWSTR, ctypes.c_void_p,
                                          ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(blob)]
        crypt.CryptProtectData.restype = wintypes.BOOL
        kernel.LocalFree.argtypes = [ctypes.c_void_p]
        kernel.LocalFree.restype = ctypes.c_void_p
        source = (ctypes.c_ubyte * len(self.code)).from_buffer_copy(self.code.encode())
        plain = blob(len(source), source)
        encrypted = blob()
        self.assertTrue(crypt.CryptProtectData(ctypes.byref(plain), None, None, None, None, 1, ctypes.byref(encrypted)))
        try:
            self.path.write_bytes(ctypes.string_at(encrypted.data, encrypted.size))
        finally:
            kernel.LocalFree(encrypted.data)
        self.assertEqual(pairing.read_pairing(), self.code)


if __name__ == "__main__":
    unittest.main()
