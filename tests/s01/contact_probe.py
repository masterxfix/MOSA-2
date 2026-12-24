"""Synthetic PC/SC responses. No reader needed."""
import unittest
from scripts.s01 import m2_kontakt as m

OK = b'\x90\x00'
INFO = b'\0\xa1\x01\x82\x66U2F_V2\x68FIDO_2_1'


class Probe(unittest.TestCase):
    def test_wait(self):
        class Empty:
            def SCardConnectW(self,*args):
                return -2146434967  # signed 0x80100069
        t = [0]
        messages = []
        result = m.wait_for_contact(Empty(),None,lambda:t[0],
            lambda delta:t.__setitem__(0,t[0]+delta),messages.append)
        self.assertIn("80100069",result)
        self.assertEqual(t[0],60)
        self.assertEqual(len(messages),3)

    def test_recover(self):
        from unittest.mock import patch
        with patch.object(m,'probe',side_effect=[0x80100069,0x8010000C,'OK']) as probe:
            self.assertEqual(m.wait_for_contact(None,None,sleep=lambda _:None,notify=lambda _:None),'OK')
            self.assertEqual(probe.call_count,3)
        with patch.object(m,'probe',side_effect=m.Stop('Abfrage')) as probe:
            with self.assertRaises(m.Stop):
                m.wait_for_contact(None,None,notify=lambda _:None)
            self.assertEqual(probe.call_count,1)

    def test_cleanup(self):
        class Fake:
            def SCardConnectW(self,ctx,name,mode,protocol,handle,active):
                handle._obj.value=123
                active._obj.value=2
                return 0
            def SCardBeginTransaction(self,handle):
                return 0
            def SCardStatusW(self,handle,name,length,state,protocol,atr,size):
                name.value=m.READER
                atr[:len(m.CONTACT)]=m.CONTACT
                size._obj.value=len(m.CONTACT)
                return 0
            def SCardTransmit(self,handle,pci,buf,length,unused,out,size):
                if self.fail_send:
                    return 1
                raw = {m.SELECT:b'U2F_V2',m.INFO:INFO}[bytes(buf)]+OK
                out[:len(raw)]=raw
                size._obj.value=len(raw)
                return 0
            def SCardEndTransaction(self,handle,mode):
                self.events.append(('end',mode))
            def SCardDisconnect(self,handle,mode):
                self.events.append(('disconnect',mode))
        for failure in (False,True):
            pc=Fake()
            pc.events=[]
            pc.fail_send=failure
            if failure:
                with self.assertRaises(m.Stop):
                    m.probe(pc,None)
            else:
                self.assertIn('GetInfo OK',m.probe(pc,None))
            self.assertEqual(pc.events,[('end',0),('disconnect',0)])

    def test_chain(self):
        calls = []
        answers = iter([b'U2F_V2'+OK, INFO[:4]+b'\x61\x10', INFO[4:]+OK])
        def send(cmd):
            calls.append(cmd)
            return next(answers)
        self.assertEqual(m.diagnose(lambda:m.CONTACT,send),'Kontakt: FIDO2 GetInfo OK')
        self.assertEqual(calls,[m.SELECT,m.INFO,bytes.fromhex('00c0000010')])

    def test_unknown(self):
        with self.assertRaises(m.Stop):
            m.diagnose(lambda:b'',self.fail)
        self.assertIn('NFC',m.diagnose(lambda:m.NFC,self.fail))

    def test_change(self):
        with self.assertRaises(m.Stop):
            m.diagnose(iter([m.CONTACT,m.NFC]).__next__,lambda cmd:INFO+OK)

    def test_invalid(self):
        for response in [b'',b'\x6a\x82',b'\x01'+OK,INFO[:-1]+OK,b'\0\xa1\x01\x81\x68'+OK]:
            with self.assertRaises(m.Stop):
                m.diagnose(lambda:m.CONTACT,lambda cmd:response)

    def test_unrelated_data(self):
        self.assertIn('nicht bestaetigt',m.diagnose(lambda:m.CONTACT,
            lambda cmd:b'\0\xa2\x01\x81\x66U2F_V2\x02\x68FIDO_2_1'+OK))


if __name__ == '__main__':
    unittest.main()
