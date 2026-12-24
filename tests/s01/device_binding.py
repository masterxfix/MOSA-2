"""Synthetic device only. Never load a desktop key or send a real reader ID."""
import base64
import hashlib
import os
import time
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def digest(b):
    return hashlib.sha256(b).hexdigest()


def decode(s):
    return base64.urlsafe_b64decode(s+'===')


def verify_binding(ctx, other, post, signed):
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(os.environ['S01_FIXTURE_SEED']))
    device = digest(key.public_key().public_bytes_raw())
    reader = digest(b'fixture-reader')
    epoch = 'a'*32
    fields = ['synthetic_market','synthetic_portfolio','synthetic_journal']

    def begin():
        cred = signed()
        result = post(ctx,'finish',credential=cred)
        assert result['level']=='S1' and result['nonce']
        return result['nonce'],digest(decode(cred['rawId'])),digest(decode(cred['response']['signature']))

    def make(binding, route='nfc', position='on_reader', generation=epoch,
             slot=reader, signer=key):
        message = '|'.join(('m2-s01-presence-v1',*binding,device,slot,generation,route,position))
        return dict(route=route,position=position,epoch=generation,
                    signature=signer.sign(message.encode()).hex())

    def check(n, session=ctx, op='viewFixture', **data):
        reply=post(session,op,**data)
        assert reply['level']=='S'+str(n) and reply['fields']==fields[:n], (op,n,reply['level'])
        assert (reply['nonce'] is not None)==(n>1)
        return reply['nonce']

    def submit(n, proof, session=ctx):
        return check(n,session,'presence',proof=proof)

    for level,mode in [(2,('nfc','on_reader')),(3,('smart_card','inserted'))]:
        for _ in range(3):
            binding=begin()
            proof=make(binding,*mode)
            submit(0,proof,other)
            next_nonce=submit(level,proof)
            check(level)
            next_binding=(next_nonce,*binding[1:])
            renewal=make(next_binding,*mode)
            submit(level,renewal)
            check(1,op='removed')
            submit(1,renewal)
        print('S'+str(level)+' view, renewal, foreign session, removal x3 PASS')
    binding=begin()
    proof=make(binding)
    submit(2,proof)
    submit(1,proof)
    for reason in ('reader','card','assertion','key','mismatch','unknown','missing'):
        b=begin()
        invalid={
            'reader':make(b,slot=digest(b'other')),
            'card':make((b[0],'0'*64,b[2])),
            'assertion':make((b[0],b[1],'0'*64)),
            'key':make(b,signer=Ed25519PrivateKey.generate()),
            'mismatch':make(b,'nfc','inserted'),
            'unknown':make(b,'unknown','inserted'),
            'missing':dict(route='smart_card',position='inserted'),
        }[reason]
        submit(1,invalid)
        submit(1,make(b))
    for changes in (dict(generation='b'*32),dict(route='smart_card',position='inserted')):
        b=begin()
        nonce=submit(2,make(b))
        submit(1,make((nonce,*b[1:]),**changes))
    b=begin()
    nonce=submit(3,make(b,'smart_card','inserted'))
    time.sleep(.92)
    check(1)
    submit(1,make((nonce,*b[1:]),'smart_card','inserted'))
    b=begin()
    submit(2,make(b))
    post(ctx,'lock')
    check(0)
    print('Binding, credential, assertion, continuity, replay, timeout and lock PASS')
