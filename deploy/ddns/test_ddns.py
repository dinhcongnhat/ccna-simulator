import json
import os
from unittest import TestCase
from unittest.mock import patch, MagicMock

import onenetlab_ddns as ddns


def response(data):
    reply = MagicMock()
    reply.__enter__.return_value.read.return_value = data
    return reply


class DdnsTests(TestCase):
    @patch.object(ddns.https, "open")
    def test_mismatch_or_private_ip_never_reaches_cloudflare(self, fetch):
        for values in ((b"1.1.1.1", b"8.8.8.8", b"invalid"), (b"10.0.0.2", b"10.0.0.2", b"127.0.0.1")):
            fetch.side_effect = [response(v) for v in values]
            with self.assertRaises(RuntimeError):
                ddns.sync()

    @patch.object(ddns.https, "open")
    def test_fallback_after_timeout(self, fetch):
        fetch.side_effect = [TimeoutError(), response(b"1.1.1.1"), response(b"1.1.1.1\n")]
        self.assertEqual(ddns.public_ipv4(), "1.1.1.1")

    @patch.object(ddns, "public_ipv4", return_value="1.1.1.1")
    @patch.object(ddns, "cloudflare", return_value="1.1.1.1")
    def test_unchanged(self, cf, _):
        ddns.sync()
        cf.assert_called_once_with()

    @patch.object(ddns, "public_ipv4", return_value="1.1.1.1")
    @patch.object(ddns, "cloudflare", side_effect=["8.8.8.8","1.1.1.1","8.8.8.8"])
    def test_failed_readback(self, cf, _):
        with self.assertRaises(RuntimeError):
            ddns.sync()

    @patch.dict(os.environ, CF_ZONE_ID="a"*32, CF_RECORD_ID="b"*32, CREDENTIALS_DIRECTORY="/test")
    @patch.object(ddns.Path, "read_text", return_value="test-only")
    @patch.object(ddns, "public_ipv4", return_value="1.1.1.1")
    @patch.object(ddns.https, "open")
    def test_changed_and_wrong_record(self, fetch, *_):
        def record(ip, name=ddns.DOMAIN):
            entry = dict(id="b"*32, type="A", name=name, content=ip, ttl=1, proxied=False)
            return response(json.dumps(dict(result=entry, success=True)).encode())
        fetch.side_effect = [record("8.8.8.8", "another.example")]
        with self.assertRaises(RuntimeError):
            ddns.sync()
        self.assertEqual(fetch.call_count, 1)
        fetch.reset_mock()
        fetch.side_effect = [record("8.8.8.8"), record("1.1.1.1"), record("1.1.1.1")]
        ddns.sync()
        requests = [c.args[0] for c in fetch.call_args_list]
        self.assertEqual([r.method for r in requests], ["GET", "PATCH", "GET"])
        self.assertEqual(json.loads(requests[1].data), {"content":"1.1.1.1"})
