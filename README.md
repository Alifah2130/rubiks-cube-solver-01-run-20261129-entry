[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Alifah2130/rubiks-cube-solver-01-run-20261129-entry/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Alifah2130/rubiks-cube-solver-01-run-20261129-entry/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver

A deterministic two-phase (Kociemba-style) solver for the 3x3x3 cube, written from scratch in pure Node.js with no dependencies. It reads each scrambled cube's 54-letter facelet string and writes a short half-turn-metric solution.

How it works: the search is budgeted by node count, never by wall clock, so re-runs are byte-identical. Pruning tables are built at runtime by breadth-first search, so nothing is shipped — the repository holds only the solver and its licence. On the kit's practice set it solves all 10 cubes (average about 22 moves) in roughly 30 seconds for the whole set.

Entry for the make.fun bounty: https://make.fun/bounty/rubiks-cube-solver-01-run-20261129
