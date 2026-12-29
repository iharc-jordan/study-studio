"""Link an authenticated local browser to the optional tutor without storing progress."""
import asyncio
from contextlib import suppress
import re
import time

from .tutor_ai import TutorAI, _validate

# A transcript can arrive during shutdown. Retain it for the next matching
# browser poll only, bounded in time and by session count.
TAIL_TTL = 180
PHASES = ("predict", "learn", "practice", "debrief", "reflect")
METER = {"course": "es", "key": "meter", "instructions": "", "history": []}


class InvalidRequest(ValueError):
    """Only the fixed messages from this class may be returned to a caller."""


def require(ok, message="Check the activity and try again."):
    if not ok:
        raise InvalidRequest(message)


def _session(body):
    run, rev = body.get("id"), body.get("rev")
    require(isinstance(run, str) and re.fullmatch("[a-f0-9]{20}", run))
    require(type(rev) is int and rev >= 0)
    return run, rev


def _voice_id(body):
    vid = body.get("voiceId")
    require(isinstance(vid, str) and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", vid),
            "Refresh Studio to use the updated voice controls.")
    return (*_session(body), vid)


def _context(body):
    # The study engine supplies the stage-specific lesson. Do not pass a whole
    # browser request, additional messages, files or account details to Codex.
    run, _ = _session(body)
    ctx = body.get("context")
    require(isinstance(ctx, dict))
    lesson = ctx.get("lesson")
    require(isinstance(lesson, dict) and lesson.get("phase") in PHASES,
            "The tutor is paused during recall and the fire baseline.")
    require(ctx.get("course") in ("es", "fire") and ctx.get("key") == run + ":" + lesson["phase"])
    require(lesson["phase"] == "reflect" or "caseData" not in lesson)
    require(not {"answers", "materials", "cases", "draft", "notes", "marks", "bank"}.intersection(lesson))
    instructions = ctx.get("instructions")
    require(isinstance(instructions, str) and 0 < len(instructions.strip()) <= 64000)
    history = ctx.get("history")
    require(isinstance(history, list) and len(history) <= 12)
    for item in history:
        require(isinstance(item, dict) and set(item) == {"role", "text"})
        require(item["role"] in ("user", "assistant") and isinstance(item["text"], str)
                and 0 < len(item["text"].strip()) <= 12000)
    return {key: ctx[key] for key in ("course", "key", "instructions", "history")}


class Bridge:
    def __init__(self, ai: TutorAI):
        self.ai = ai
        self.lock = asyncio.Lock()
        self.voice = None
        self.cancelled = {}
        self.tails = {}

    def _expire(self):
        now = time.monotonic()
        for entries, count in ((self.cancelled, 256), (self.tails, 4)):
            while entries:
                first = next(iter(entries))
                if now - entries[first][0] < TAIL_TTL and len(entries) <= count:
                    break
                del entries[first]

    def _remember(self, identity, response):
        if response.get("items") or response.get("notice"):
            self.tails[identity] = (time.monotonic(), response)

    async def _finish(self):
        identity, context = self.voice
        try:
            result = await self.ai.action("/stop", {}, context)
            return {**result, "voiceId": identity[2]}
        finally:
            self.voice = None

    async def handle(self, path, body):
        try:
            _validate(path, body)
        except ValueError as exc:
            # _validate emits fixed input guidance, never raw payloads.
            raise InvalidRequest(str(exc)) from None
        identity = _voice_id(body) if path in ("/voice", "/poll", "/stop") else None
        self._expire()
        if path == "/stop":
            # This may overtake the offer or arrive while it holds the lock.
            self.cancelled.pop(identity, None)
            self.cancelled[identity] = (time.monotonic(),)
        async with self.lock:
            if path == "/usage":
                return await self.ai.action(path, {}, self.voice[1] if self.voice else METER)
            if path in ("/stop", "/poll"):
                if not self.voice or self.voice[0] != identity:
                    saved = self.tails.pop(identity, None)
                    return saved[1] if saved else {"live": False, "items": [], "voiceId": identity[2]}
                if path == "/stop":
                    return await self._finish()
                result = await self.ai.action(path, {}, self.voice[1])
                if not result.get("live"):
                    self.voice = None
                return {**result, "voiceId": identity[2]}

            require(not self.voice, "Please end the other voice session first.")
            context = _context(body)
            if path == "/chat":
                return await self.ai.action(path, {"text": body["text"]}, context)
            require(identity not in self.cancelled and identity not in self.tails, "The call was cancelled.")
            result = await self.ai.action(path, {"sdp": body["sdp"]}, context)
            # The server needs only the identity after the offer is accepted.
            self.voice = (identity, {"key": context["key"], "course": context["course"]})
            if identity in self.cancelled:
                self._remember(identity, await self._finish())
                raise InvalidRequest("The call was cancelled.")
            return {**result, "voiceId": identity[2]}

    async def tick(self):
        self._expire()
        if self.voice and not self.lock.locked():
            async with self.lock:
                identity = self.voice[0]
                try:
                    await self.ai.tick()
                    if not self.ai.call:
                        self._remember(identity, await self._finish())
                except Exception:
                    # Even a broken voice connection must leave local lessons
                    # available. No raw RPC errors or transcript text in logs.
                    self.voice = None
                    self._remember(identity, {
                        "live": False, "items": [], "voiceId": identity[2],
                        "notice": "Voice disconnected. Reconnect or continue locally."
                    })
                    with suppress(Exception):
                        await self.ai.close()

    async def close(self):
        async with self.lock:
            self.voice = None
            self.cancelled.clear()
            self.tails.clear()
            await self.ai.close()
