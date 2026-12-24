"""Deterministic contract checks, no live identities or connected accounts."""
from policy import Session
nfc, contact = "fido2_nfc","fido2_contact"
def begin(mode):
    s = Session()
    s.observe(mode, 0)
    assert s.level == 0
    assert s.confirmed(mode, 0)
    return s

for src, dst in [(contact,nfc),(nfc,contact)]:
    s = begin(src)
    s.observe("no_card", .1)
    s.observe(dst, .2)
    assert s.level == 1 and not s.confirmed(src,.2)
    assert s.confirmed(dst,.3)
    s.observe("other_card",.4)
    s.observe(src,.5)
    assert s.level == 1
    for failure in ("unavailable","offline"):
        t = begin(src)
        if failure=="unavailable":
            t.observe(failure,.1)
            assert t.level == 1
        else:
            assert t.check(.89)>1 and t.check(.9)==1
        t.observe(src,1)
        assert t.level==1
print("C04 C05 E03 position changes, loss and timeout OK")
for n in range(4):
    s = Session() if n==0 else begin(contact if n==3 else nfc)
    if n==1: s.observe("no_card",.1)
    assert s.check(.2)==n
    expected = set()
    if n>=1: expected.update(["market","forecast"])
    if n>=2: expected.update(["portfolio","cost","risk","pnl"])
    if n>=3: expected.update(["cash","journal","tax"])
    assert set(s.view(.2)) == expected
    for op, minimum in {"nova_market":1,"nova_depot":2,"nova_assets":3,
                        "codex_diagnostics":1,"correct":3,"sc_read":3}.items():
        assert s.perform(op,.2)==(n>=minimum)
    assert (s.entry=="corrected")== (n==3)
    for op in ("trade","sc_write","unknown","codex_read","codex_setting","setting"):
        assert not s.perform(op,.2)
    s.allow_once("codex_read",.3)
    assert s.perform("codex_read",.3)==(n==3) and not s.perform("codex_read",.3)
    s.allow_once("codex_setting",.4)
    assert not s.perform("trade",.4) and not s.perform("sc_write",.4)
    assert s.perform("codex_setting",.4)==(n==3) and not s.perform("codex_setting",.4)
    s.allow_once("setting",.5)
    s.observe("no_card",.6)
    assert not any(s.perform(op,.6) for op in ("setting","nova_depot","nova_assets","codex_read"))
    assert not s.view(60)
print("D01-D05 E04 F01 F02 role matrix, grants, expiry OK")
