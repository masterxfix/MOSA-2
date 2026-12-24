"""Isolated S01 reference model. No M2, SC or production session access."""
from dataclasses import dataclass, field

# Fictional data. Only the server model owns the role-to-field mapping.
FIELDS = {1: ("market", "forecast"), 2: ("portfolio", "cost", "pnl", "risk"),
          3: ("cash", "journal", "tax")}
POSITION = {"fido2_nfc": 2, "fido2_contact": 3}


@dataclass
class Session:
    level: int = 0
    position: str = "no_card"
    expires: float = 0
    seen: float = 0
    grants: set = field(default_factory=set)
    setting: int = 0
    entry: str = "demo"

    def lock(self, level):
        self.level = level
        self.grants.clear()

    def check(self, now):
        if now >= self.expires:
            self.lock(0)
        elif now - self.seen >= 0.9 and self.level > 1:
            self.lock(1)
        return self.level

    def observe(self, position, now):
        self.check(now)
        if position != self.position or position not in POSITION:
            self.lock(min(1, self.level))
        self.position, self.seen = position, now

    def confirmed(self, position, now):
        # Called after virtual WebAuthn verification. Sensor linkage is synthetic.
        self.check(now)
        if position != self.position or position not in POSITION or now - self.seen >= 0.9:
            return False
        self.lock(POSITION[position])
        self.expires = now + 60
        return True

    def view(self, now):
        n = self.check(now)
        return {key: "synthetic-" + key for i, group in FIELDS.items() if i <= n for key in group}

    def allow_once(self, action, now):
        if self.check(now) == 3 and action in ("codex_read","codex_setting","setting"):
            self.grants.add(action)

    def perform(self, action, now):
        n = self.check(now)
        if action in ("setting", "codex_setting", "codex_read") and n == 3 and action in self.grants:
            self.grants.remove(action)
            if action != "codex_read":
                self.setting += 1
            return True
        if n == 3 and action == "correct":
            self.entry = "corrected"
            return True
        return n >= {"nova_market":1, "nova_depot":2, "nova_assets":3,
                     "codex_diagnostics":1, "sc_read":3}.get(action, 99)
