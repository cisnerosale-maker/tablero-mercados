import sys
sys.path.insert(0, "scripts")
import update_paises as U
e = U.bcrd_embi("2026-11-20")
print({k: v[-2:] for k, v in e.items() if k in ("Brasil", "Uruguay", "LATINO")})
