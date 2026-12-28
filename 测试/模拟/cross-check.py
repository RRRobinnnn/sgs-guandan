"""Independent seeds. Score every synthetic table with the shipping browser implementation."""
import json
from pathlib import Path
import subprocess

import numpy as np

import verify as v


SEEDS = (31415926, 27182818, 14142135)
SCORER = Path(__file__).resolve().parents[2] / "服务" / "static" / "unified-score.js"
JS = r"""
const fs = require('node:fs');
const score = require('node:vm').runInNewContext(fs.readFileSync(process.argv[1], 'utf8')+'\nSGSScore');
const rows = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(rows.map(([a,b])=>score.texas(a,b).scores)));
"""


def main():
    v.fun = v.compile_cpp()
    v.physical()
    checked = 0
    for seed in SEEDS:
        v.SEED = seed
        pool = {}
        for n in range(4, 9):
            meta, delta = v.draw(n, m=30000)
            valid = (meta[:, 16:18] > 0).all(axis=1)
            finish = np.mean(valid & (meta[:, 18] <= 35 * 60))
            assert finish >= .90
            delta = delta[valid]
            raw = (delta + 400).astype(int).tolist()
            result = subprocess.run(["node", "-e", JS, str(SCORER)], input=json.dumps(raw),
                                    text=True, capture_output=True, check=True)
            observed = np.array(json.loads(result.stdout)) - 50
            net = delta.sum(axis=1)
            v.check(net, observed)
            np.testing.assert_allclose(observed, v.convert(net), rtol=0, atol=1e-10)
            assert .90 <= observed.std() / v.SD <= 1.10
            print(seed, n, len(observed), f"finish={finish:.4%}", f"SD={observed.std():.4f}", flush=True)
            checked += observed.size
            pool[n] = {"browser": observed}
        for r in v.seasons(pool, ["browser"], 60000, seed):
            shares = [r[k] for k in ("G", "T", "mix")]
            assert abs(sum(shares) - 1) < 1e-10
            if r["weeks"] >= 8:
                assert max(abs(s - 1/3) for s in shares) < .03
            print(seed, r["weeks"], "events", *(f"{s:.4%}" for s in shares), flush=True)
    print("PASS", checked, "individual scores compared, three independent seeds")


if __name__ == "__main__":
    main()
