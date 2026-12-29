"""Offline tests. No CLI, browser, real usage, transcripts or credentials required."""
import asyncio
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from desktop import tutor_ai as ai


ES = {"key": "lesson-one-practice", "course": "es", "instructions": "Practice colors.",
      "history": [{"role": "user", "text": "My kite is blue."}]}
FIRE = {**ES, "course": "fire", "instructions": "Explain the source.", "history": []}
OFFER = {"sdp": "v=0\r\nm=audio 9 example\r\nm=application 9 example\r\n"}
METER = {"used": 6, "plan": "prolite", "reset": 1234567}


class Stub:
    def __init__(self):
        self.tid = "thread"
        self.events = asyncio.Queue()
        self.start = AsyncMock()
        self.close = AsyncMock()
        self.usage = AsyncMock(return_value=(METER, True))
        self.chat = AsyncMock(return_value="Azul.")
        self.thread = AsyncMock()
        self.problem = None
        self.rpc = AsyncMock(side_effect=self._rpc)

    def emit(self, kind, **args):
        self.events.put_nowait(("thread/realtime/" + kind, {"threadId": self.tid, **args}))

    def say(self, text="respuesta", **args):
        self.emit("transcript/done", role="user", text=text, **args)

    async def _rpc(self, name, params):
        if name == "thread/realtime/start":
            self.emit("sdp", sdp="answer")
        elif name == "thread/realtime/stop":
            self.emit("closed")


class TestBridge(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.fake = Stub()
        self.new = self.enterContext(patch.object(ai, "_Client", return_value=self.fake))
        self.bridge = ai.TutorAI()
        self.addAsyncCleanup(self.bridge.close)

    async def send(self, path, body=None, ctx=ES):
        return await self.bridge.action(path, body or {}, ctx)

    async def voice(self):
        result = await self.send("/voice", OFFER)
        self.assertEqual(result, {"usage": METER, "sdp": "answer"})

    async def test_no_work_on_idle_or_poll(self):
        await self.bridge.tick()
        self.assertEqual(await self.send("/poll"), {"live": False, "items": []})
        await self.send("/stop")
        self.new.assert_not_called()

    async def test_text_uses_only_supplied_history_and_closes(self):
        self.assertEqual(await self.send("/chat", {"text": " Color? "}),
                         {"text": "Azul.", "usage": METER})
        self.fake.thread.assert_awaited_once_with(False, ES)
        self.fake.chat.assert_awaited_once_with("Color?", ES)
        self.fake.close.assert_awaited_once()

    async def test_usage_never_opens_a_thread(self):
        self.fake.usage.return_value = ({**METER, "used": 90}, False)
        report = await self.send("/usage")
        self.assertEqual(report["usage"]["used"], 90)
        self.assertFalse(report["allowed"])
        for path, data in (("/voice", OFFER), ("/chat", {"text": "test"})):
            with self.assertRaisesRegex(ai.TutorError, "reserve"):
                await self.send(path, data)
        self.fake.thread.assert_not_awaited()
        self.fake.close.assert_awaited()

    async def test_reject_bad_input_before_start(self):
        for path, data in (("/chat", {"text": " "}), ("/chat", {"text": "a" * 4001}),
                           ("/voice", {"sdp": OFFER["sdp"] + "m=video 9 example"}),
                           ("/voice", {"sdp": "v=0\nm=application"}), ("/admin", {})):
            with self.assertRaises(ValueError):
                await self.send(path, data)
        self.new.assert_not_called()

    async def test_voice_history_and_exclusive_session(self):
        await self.voice()
        self.fake.thread.assert_awaited_once_with(True, ES)
        _, sent = self.fake.rpc.await_args.args
        self.assertTrue(sent["flushTranscriptTailOnSessionEnd"])
        self.assertEqual(sent["initialItems"], ES["history"])
        self.assertIn(ES["instructions"], sent["prompt"])
        for path, data in (("/chat", {"text": "hello"}), ("/voice", OFFER)):
            with self.assertRaisesRegex(ai.TutorError, "End voice"):
                await self.send(path, data)
        self.new.assert_called_once()

    async def test_duplicate_id_removed_but_repeated_spoken_words_kept(self):
        await self.voice()
        self.fake.say(itemId="a")
        self.fake.say(itemId="a")
        self.fake.say(itemId="b")
        self.fake.say(threadId="another thread")
        self.fake.emit("transcript/done", role="system", text="secret")
        self.assertEqual(len((await self.send("/poll"))["items"]), 2)
        self.assertEqual((await self.send("/poll"))["items"], [])

    async def test_stop_includes_delayed_final_item_even_after_closed(self):
        await self.voice()

        async def delayed(*_args):
            self.fake.emit("closed")
            asyncio.get_running_loop().call_later(.03, self.fake.say)

        self.fake.rpc.side_effect = delayed
        result = await self.send("/stop")
        self.assertEqual(result["items"], [{"role": "user", "text": "respuesta"}])
        self.assertFalse(result["live"])
        self.assertEqual((await self.send("/stop"))["items"], [])
        self.fake.close.assert_awaited_once()

    async def test_context_switch_cannot_leak_items(self):
        await self.voice()
        self.fake.say("previous course")
        self.assertEqual((await self.send("/poll", ctx=FIRE))["items"], [])
        self.fake.close.assert_awaited_once()
        await self.send("/voice", OFFER, FIRE)
        _, sent = self.fake.rpc.await_args.args
        self.assertEqual(sent["initialItems"], [])
        self.assertNotIn(ES["instructions"], sent["prompt"])
        self.assertIn("No live incident", sent["prompt"])

    async def test_browser_gone_and_next_poll_receives_tail(self):
        await self.voice()
        self.fake.say()
        self.bridge.last_poll -= ai.NO_POLL + 1
        await self.bridge.tick()
        self.fake.close.assert_awaited_once()
        result = await self.send("/poll")
        self.assertFalse(result["live"])
        self.assertIn("browser", result["notice"])
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual((await self.send("/poll"))["items"], [])

    async def test_idle_and_maximum_voice_duration(self):
        for attr, seconds in (("last_speech", ai.NO_SPEECH), ("started", ai.MAX_CALL)):
            await self.voice()
            setattr(self.bridge, attr, ai.monotonic() - seconds - 1)
            await self.bridge.tick()
            self.assertFalse((await self.send("/poll"))["live"])

    async def test_capacity_loss_stops_audio_and_preserves_completed_text(self):
        await self.voice()
        self.fake.say()
        self.fake.usage.return_value = ({**METER, "used": 90}, False)
        self.bridge.checked -= ai.CHECK_EVERY + 1
        result = await self.send("/poll")
        self.assertFalse(result["live"])
        self.assertIn("reserve", result["notice"])
        self.assertEqual(result["usage"]["used"], 90)
        self.assertEqual(len(result["items"]), 1)

    async def test_unavailable_meter_closes_voice_without_revealing_errors(self):
        await self.voice()
        self.fake.usage.side_effect = OSError("private payload")
        self.bridge.checked -= ai.CHECK_EVERY + 1
        await self.bridge.tick()
        result = await self.send("/poll")
        self.assertFalse(result["live"])
        self.assertNotIn("private", str(result))
        with self.assertRaises(ai.TutorError) as e:
            await self.send("/usage")
        self.assertNotIn("private", str(e.exception))

    async def test_disconnect_does_not_retry_or_duplicate(self):
        await self.voice()
        self.fake.say()
        self.fake.problem = ai.DISCONNECTED
        self.fake.events.put_nowait(("fatal", {}))
        result = await self.send("/poll")
        self.assertEqual(result["notice"], ai.DISCONNECTED)
        self.assertFalse(result["live"])
        self.assertEqual(len(result["items"]), 1)
        self.fake.close.assert_awaited_once()
        self.new.assert_called_once()


    async def test_failed_voice_handshake_drops_unclaimed_transcripts(self):
        async def failed(name, _params):
            if name == "thread/realtime/start":
                self.fake.say("Unclaimed partial message")
                self.fake.emit("error")

        self.fake.rpc.side_effect = failed
        with self.assertRaises(ai.TutorError):
            await self.send("/voice", OFFER)
        self.fake.close.assert_awaited_once()
        self.assertIsNone(self.bridge.call)
        self.assertEqual(self.bridge.pending, [])
        self.assertEqual((await self.send("/chat", {"text": "Color?"}))["text"], "Azul.")


class TestClient(unittest.IsolatedAsyncioTestCase):
    async def test_launch_cannot_inherit_provider_credentials_or_external_services(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        settings = '[mcp_servers.sample]\nenabled = true\n'
        (root / "config.toml").write_text(settings, encoding="utf-8")
        env = {"CODEX_HOME": str(root), "OPENAI_API_KEY": "unused", "HTTPS_PROXY": "unused",
               "OPENAI_BASE_URL": "unused", "OTHER_PRIVATE_SETTING": "unused"}
        with patch.dict(os.environ, env), patch.object(ai.shutil, "which", return_value="codex"), \
                patch.object(ai.asyncio, "create_subprocess_exec", new_callable=AsyncMock) as launch:
            await ai._launch(root, root / "logs")
        args, kwargs = launch.await_args
        self.assertEqual(args[:6], ("codex", "app-server", "--listen", "stdio://", "--forced-login-method", "chatgpt"))
        self.assertIn('model_provider="openai"', args)
        self.assertIn('history.persistence="none"', args)
        self.assertIn('web_search="disabled"', args)
        self.assertIn("mcp_servers.sample.enabled=false", args)
        for feature in ai.DISABLED:
            self.assertIn(feature, args)
        self.assertEqual(kwargs["cwd"], root)
        self.assertEqual(kwargs["stderr"], asyncio.subprocess.DEVNULL)
        self.assertFalse(set(kwargs["env"]) & (set(env) - {"CODEX_HOME"}))

    async def test_thread_requires_approved_provider_sandbox_and_ephemeral_context(self):
        client = ai._Client()
        client.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        response = {"modelProvider": "openai", "isolatedDynamicTools": True, "sandbox": {"type": "readOnly"},
                    "cwd": str(client.directory), "thread": {"id": "one", "ephemeral": True}}
        client.rpc = AsyncMock(return_value=response)
        await client.thread(False, ES)
        action, params = client.rpc.await_args.args
        self.assertEqual(action, "thread/start")
        self.assertTrue(params["ephemeral"])
        self.assertTrue(params["isolatedDynamicTools"])
        self.assertFalse(params["allowProviderModelFallback"])
        self.assertEqual(params["approvalPolicy"], "never")
        self.assertEqual(params["sandbox"], "read-only")
        self.assertEqual(params["dynamicTools"], [])
        self.assertEqual(params["selectedCapabilityRoots"], [])
        self.assertEqual(params["runtimeWorkspaceRoots"], [str(client.directory)])
        for change in [{"modelProvider": "other"}, {"sandbox": {"type": "workspaceWrite"}},
                       {"isolatedDynamicTools": False}, {"cwd": str(client.directory.parent)},
                       {"thread": {"id": "two", "ephemeral": False}}]:
            client.rpc.return_value = {**response, **change}
            with self.assertRaises(ai.TutorError):
                await client.thread(False, ES)

    def test_reserved_capacity_and_multiple_windows(self):
        for percent, allowed in ((0, True), (89, True), (90, False), (100, False)):
            status = {"ordinaryUsageAllowed": True, "rateLimits": {
                "primary": {"usedPercent": 0}, "secondary": {"usedPercent": percent, "resetsAt": 42}}}
            usage, ok = ai._usage(status, "pro")
            self.assertEqual(ok, allowed)
            self.assertEqual(usage["used"], percent)
            if percent:
                self.assertEqual(usage["reset"], 42)
        for missing in ({}, {"usedPercent": None}, {"usedPercent": False}, {"usedPercent": -1}):
            with self.assertRaises(ai.TutorError):
                ai._usage({"ordinaryUsageAllowed": True, "rateLimits": {"primary": missing}}, "pro")
        result = {"rateLimits": {"primary": {"usedPercent": 10}, "credits": {"hasCredits": True}}}
        self.assertFalse(ai._usage(result, "pro")[1])

    def test_provider_and_log_redirects(self):
        ai._check_route({"chatgpt_base_url": "https://chatgpt.com/backend-api/"})
        for field in ("openai_base_url", "chatgpt_base_url", "experimental_realtime_webrtc_call_base_url"):
            with self.assertRaises(ai.TutorError):
                ai._check_route({field: "https://invalid.example"})
        for config in ({"model_providers": {"openai": {"base_url": "other"}}},
                       {"otel": {"exporter": {"http": {}}}}):
            with self.assertRaises(ai.TutorError):
                ai._check_route(config)

    def test_window_preserves_only_complete_utterances(self):
        history = [{"role": "user", "text": str(i)} for i in range(16)]
        self.assertEqual(ai._history({"history": history}), history[-12:])
        history[-2]["text"] = "x" * 8000
        self.assertEqual(ai._history({"history": history}), history[-1:])

    async def test_no_meter_or_inference_if_not_chatgpt(self):
        c = ai._Client()
        c.rpc = AsyncMock(return_value={"account": {"type": "apiKey", "planType": "pro"}})
        with self.assertRaisesRegex(ai.TutorError, "Sign in"):
            await c.usage()
        c.rpc.assert_awaited_once()

    async def test_close_on_unexpected_auth_or_tool_call(self):
        for msg in ({"method": "account/updated", "params": {"authMode": "apiKey"}},
                    {"method": "item/started", "params": {"item": {"type": "commandExecution"}}},
                    {"id": 1, "method": "item/tool/call", "params": {}}):
            c = ai._Client()
            c.proc = MagicMock(returncode=None)
            c.proc.stdin.is_closing.return_value = False
            c.proc.stdout.readline = AsyncMock(side_effect=[json.dumps(msg), ""])
            await c._read()
            c.proc.kill.assert_called_once()
            self.assertIsNotNone(c.problem)

    async def test_text_result_is_complete_and_from_the_right_thread(self):
        c = ai._Client()
        c.tid = "a"
        c.rpc = AsyncMock(return_value={"turn": {"id": "turn"}})
        for key, answer in (("a", "Azul"), ("b", "Incorrect")):
            c.events.put_nowait(("item/completed", {"threadId": key,
                                 "item": {"type": "agentMessage", "text": answer}}))
        c.events.put_nowait(("turn/completed", {"threadId": "a", "turn": {"id": "turn", "status": "completed"}}))
        self.assertEqual(await c.chat("Color?", ES), "Azul")
        prompt = c.rpc.await_args.args[1]["input"][0]["text"]
        self.assertEqual(prompt.count("Color?"), 1)
        self.assertIn("kite", prompt)


if __name__ == "__main__":
    unittest.main()
