import unittest

from m027.install_storage import revised, ROOT, MARKET, LABEL, TAG, active

class Schedule(unittest.TestCase):
    def test_only_own_entry(self):
        before=b"* * * * * php "+MARKET+b"\n* * * * * php "+LABEL+b"x\n# other\n"
        path=lambda sha: ROOT+"/"+sha*40+"/storage.php"
        first=revised(before,"/usr/bin/php",path("a"),22)
        self.assertTrue(first.startswith(before))
        second=revised(first,"/usr/bin/php",path("b"),26)
        self.assertEqual(second,revised(before,"/usr/bin/php",path("b"),26))
        self.assertEqual(len(active(second,TAG)),1)
        for malformed in (first+first, b"", before+b"old "+TAG+b"\n"):
            with self.assertRaises(ValueError):
                revised(malformed,"/usr/bin/php",path("a"),18)

if __name__=="__main__":
    unittest.main()
