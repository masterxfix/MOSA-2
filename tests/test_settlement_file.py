import io
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from scripts.market_collector.euronext_files import settlement


class Settlement(unittest.TestCase):
    def test_full_selection_and_no_false_close_on_download_failure(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as archive:
            archive.writestr('rows.csv', 'Euronext\nMifidInstrumentID,PublicationDateTime,Venue,TradeUniqueIdentifier\n'
                             'DE0000000001,2026-12-15T15:22:00Z,XOSL,a\n'
                             'DE0000000001,2026-12-14T15:22:00Z,XOSL,b\n'
                             'DE0000000001,2026-12-15T17:55:00Z,XOSL,c\n')
        def get(url, limit):
            self.assertIn('/EQUITIES/SINCE_PREVIOUS_TRADING_DAY/OSL', url)
            return buf.getvalue()
        with tempfile.TemporaryDirectory() as root:
            args = ('OSL-EQUITIES', Path(root), {'DE0000000001'})
            now = datetime(2026, 12, 15, 18, tzinfo=timezone.utc)
            report = settlement(*args, get, now)
            self.assertEqual(report['assets']['DE0000000001']['records'], 1)
            self.assertNotEqual(settlement(*args, lambda *_: b'', now)['status'], 'ok')
