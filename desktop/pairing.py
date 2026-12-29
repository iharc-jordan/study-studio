"""Read an optional Windows user-protected pairing file. Never write credentials."""
import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import re


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def _unprotect(ciphertext: bytes) -> bytes | None:
    """Decrypt using the current Windows user. Do not display credential prompts."""
    if os.name != "nt":
        return None
    crypt = ctypes.WinDLL("Crypt32.dll", use_last_error=True)
    kernel = ctypes.WinDLL("Kernel32.dll", use_last_error=True)
    crypt.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)
    ]
    crypt.CryptUnprotectData.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    source = (ctypes.c_ubyte * len(ciphertext)).from_buffer_copy(ciphertext)
    encrypted = _Blob(len(source), source)
    plain = _Blob()
    # No optional entropy, no UI (CRYPTPROTECT_UI_FORBIDDEN).
    if not crypt.CryptUnprotectData(ctypes.byref(encrypted), None, None, None,
                                    None, 1, ctypes.byref(plain)):
        return None
    try:
        return ctypes.string_at(plain.data, plain.size)
    finally:
        ctypes.memset(plain.data, 0, plain.size)
        kernel.LocalFree(plain.data)


def read_pairing() -> str | None:
    local = os.environ.get("LOCALAPPDATA")
    if not local or not Path(local).is_absolute():
        return None
    path = Path(local) / "StudyStudioDistribution" / "pairing.dpapi"
    try:
        if (path.parent.is_symlink() or path.parent.is_junction()
                or path.is_symlink() or not path.is_file()):
            return None
        with path.open("rb") as handle:
            encrypted = handle.read(16385)
        if not 0 < len(encrypted) <= 16384:
            return None
        code = _unprotect(encrypted)
        if code and re.fullmatch(rb"[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{26}", code):
            return code.decode("ascii")
    except (OSError, ValueError):
        pass
    return None
