"""M03.1 – Offline fixtures only. No account, no network."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]

def weekly_remaining(*windows):
    weeks = [used for minutes, used in windows if minutes == 10080]
    if len(weeks) == 1 and type(weeks[0]) is int and 0 <= weeks[0] <= 100:
        return 100 - weeks[0]
    return None

class Lab(unittest.TestCase):
    def test_windows(self):
        week, short = (10080, 29), (300, 85)
        for pair in [(week, short), (short, week), (week,)]:
            self.assertEqual(weekly_remaining(*pair), 71)
        for pair in [(), (short,), (week,week), ((10080,101),), ((10080,None),)]:
            self.assertIsNone(weekly_remaining(*pair))
        self.assertEqual(weekly_remaining((10080,100)),0)
        self.assertEqual(weekly_remaining((10080,0)),100)

    def test_reference(self):
        fragment = (ROOT/'assets/main-ai.html').read_text().strip()
        self.assertIn(fragment, (ROOT/'ai.html').read_text())
        self.assertIn('>71 %</text>', fragment)
        self.assertIn('stroke-dasharray="71 100"', fragment)
        self.assertIn(f'{100-(268+12)//10} % Rest',fragment)
        self.assertEqual(fragment.count('<details '),7)
        self.assertNotIn('<script',fragment)
        self.assertNotIn('<form',fragment)
        self.assertNotIn('https:',fragment)

if __name__ == '__main__':
    unittest.main()
