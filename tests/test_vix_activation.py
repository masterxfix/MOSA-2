"""Regression tests for the pinned VIX collector's activation gate."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch


class VixActivation(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parents[1] / 'scripts/activate_market_sentiment.py'
        spec = importlib.util.spec_from_file_location('activation', path)
        self.mod = importlib.util.module_from_spec(spec)
        self.remote = Mock()
        self.remote.releases.PERIODIC = '/test'
        with patch.dict(sys.modules, market_release_check=self.remote):
            spec.loader.exec_module(self.mod)
        self.status = dict(release='rev', start=100, readings='stored', fetched=100, points=1, fresh=True, sentiment=True)

    def verify(self, **changes):
        self.remote.php.side_effect = [dict(self.status, **changes), {'1': 21}]
        with patch.dict(os.environ, GITHUB_SHA='rev'), patch.object(self.mod, 'time') as clock:
            clock.monotonic.side_effect = [0, 1, 301]
            clock.time.return_value = 100
            self.mod.verify_index(None, None, {'1': 20})

    def test_requires_fresh_minutes_and_active_pin(self):
        for changes in [dict(points=0), dict(fetched=99), dict(fresh=False), dict(start=99),
                        dict(release='old'), dict(sentiment=False)]:
            with self.subTest(**changes), self.assertRaisesRegex(RuntimeError,'incomplete'):
                self.verify(**changes)

    def test_missing_reading(self):
        with self.assertRaisesRegex(RuntimeError, 'VIX source readback'):
            self.verify(readings='invalid')

    def test_valid(self):
        self.verify()
