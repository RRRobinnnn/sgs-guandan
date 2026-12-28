"""Compare independently validated raw match streams, including pre-change audit rows."""
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "服务"))
import unified

seasons = json.load(sys.stdin)
cells = 0
for i, (u, expected) in enumerate(seasons):
    unified.validate(u)
    actual = unified.summaries(u)
    assert len(actual) == len(expected)
    for j, (rows, want) in enumerate(zip(actual, expected)):
        assert len(rows) == len(want)
        for k, (row, reference) in enumerate(zip(rows, want)):
            assert len(row) == len(reference)
            for col, (a, b) in enumerate(zip(row, reference)):
                assert a == b or (isinstance(a, (int, float)) and isinstance(b, (int, float))
                                  and math.isclose(a, b, abs_tol=1e-9, rel_tol=0)), (i, j, k, col, a, b)
                cells += 1
print("Compared", cells, "cells from", len(seasons), "synthetic seasons")
