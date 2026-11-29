[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/qsc985/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/qsc985/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

A Rubik's Cube solver for the make.fun bounty `rubiks-cube-solver-01-run-20261129`:
my own from-scratch implementation of Kociemba's two-phase algorithm in a single
`main.ts` (Node 22, no dependencies, nothing installed at run time).

How it works:

- The cube is a cubie model (corner/edge permutation + orientation). Phase 1 brings
  the cube into the subgroup where corners and edges are oriented and the four
  middle-slice edges sit in the middle layer; phase 2 then solves inside that
  subgroup with only quarter turns of U/D and half turns of R/L/F/B.
- All move tables and pruning tables are computed at start-up, deterministically:
  twist/flip/slice move tables, a combined (twist, flip) pruning table (the exact
  distance in the orientation projection), and the combined
  (corner permutation, slice permutation) and (edge permutation, slice permutation)
  pruning tables for phase 2.
- Both phases are searched with IDA*. For each phase-1 solution found, phase 2 is
  run immediately (to the shortest length that can still improve the best total so
  far), and phase 1 is tried at increasing depths, so longer phase-1 prefixes that
  pay for themselves with a shorter phase 2 are found too.
- The search is budgeted by NODE COUNTS, never by the wall clock, so two runs on
  the same set write byte-identical `solution.txt` files. The whole set of 10 cubes
  runs well inside the 60-second wall budget.

Practice-set score: 641,301 (house baseline two-phase 1.0.0: 564,967), all 10 cubes
solved in 16–22 moves, in ~22 s on one CPU.

Run it:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `<id>/cube.txt` for each instance and writes `<id>/solution.txt`.
