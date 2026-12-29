"""Dispose of this isolated desktop listener when the browser test closes stdin."""
import asyncio
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop.server import Desktop


async def main():
    app = Desktop(production=False)  # Random loopback port, no tutor or saved pairing.
    async with await app.listen():
        print(f"http://{app.host}/", flush=True)
        await asyncio.to_thread(sys.stdin.read, 1)


if __name__ == "__main__":
    asyncio.run(main())
