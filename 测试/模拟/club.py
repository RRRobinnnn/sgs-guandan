"""12 club days, 26 players, 3 GD tables + 1 TX table. No private data."""
import numpy as np
import verify as sim


def main():
    sim.fun = sim.compile_cpp()
    rng = np.random.default_rng(382715)
    # Sample complete two-period tables. All players have equal skill.
    pools = {}
    for n in range(4, 9):
        meta, net = sim.draw(n, scenario=81)
        ok = (meta[:, 16:18] > 0).all(axis=1)
        d = net[ok].sum(axis=1)
        pools[n] = sim.convert(d)
        sim.check(d, pools[n])
    total = 60000
    games = np.zeros((total, 26), dtype=int)
    points = np.zeros_like(games, dtype=float)
    seats = np.zeros(5, dtype=int)
    # 8 GD-only and 3 TX-only players. The other 15 accept either game.
    # Every attendance draw fits both preferences, even with just 16 present.
    for _ in range(12):
        sizes = rng.choice(np.arange(4, 9), total, p=[.25, .35, .30, .07, .03])
        for n in range(4, 9):
            rows = np.flatnonzero(sizes == n)
            k = len(rows)
            seats[n - 4] += k
            present = rng.random((k, 26)).argsort(axis=1)[:, :12+n]
            order = np.where(present < 8, -1, np.where(present < 11, 1, 0))
            players = np.take_along_axis(present, order.argsort(axis=1, kind="stable"), axis=1)
            assert (players[:, 12:] >= 8).all()
            assert not np.isin(players[:, :12], [8, 9, 10]).any()
            gd = sim.g_table(rng, k, 3)
            tx = pools[n][rng.integers(len(pools[n]), size=k)]
            # Rotate participants across complete, correlated tables.
            sample = np.concatenate([np.take_along_axis(x, rng.random(x.shape).argsort(axis=1), axis=1)
                                     for x in (gd, tx)], axis=1)
            assert np.abs(sample.sum(axis=1)).max() < 1e-8
            index = (rows[:, None], players)
            points[index] += sample * (games[index] < 8)
            games[index] += 1
    assert games.sum() == seats @ np.arange(16, 21)
    assert (games <= 12).all()
    eligible = games >= 8
    assert eligible.any(axis=1).all()
    scores = np.where(eligible, 1000 + points / np.sqrt(8), -np.inf)
    top = scores >= scores.max(axis=1, keepdims=True) - 1e-9
    shares = top / top.sum(axis=1, keepdims=True)
    print("seasons", total, "TX 4-8 counts", seats, "eligible per season", round(eligible.sum()/total, 3))
    for label, subset in [("GD", slice(8)), ("TX", slice(8, 11)), ("flex", slice(11, 26))]:
        qualified = eligible[:, subset]
        expected = (qualified.sum(axis=1)/eligible.sum(axis=1)).mean()
        observed = shares[:, subset].sum(axis=1).mean()
        group = scores[:, subset][qualified]
        print(label, "qualified share %.3f%% | title share %.3f%% | mean %.3f | sd %.3f" %
              (expected*100, observed*100, group.mean(), group.std()))
        assert abs(observed - expected) < .02 and abs(group.mean() - 1000) < .2
    print("PASS | missing players never take a slot, first eight results per player")


if __name__ == "__main__":
    main()
