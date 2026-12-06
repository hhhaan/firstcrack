"""Block reads shared by the Modbus and S7 adapters.

Channels that sit next to each other are read in one request, as Artisan's optimizer does. Each
adapter says what a channel's span is (group, first unit, unit count: Modbus registers, S7 bytes),
makes the wire call and decodes. This module merges spans into blocks, hands out a channel's part
of a block read in this read(), and counts block failures across reads.
"""

from typing import Any

# A block that fails this many reads in a row is off until reconnect. It must stay under
# config.STALE_TOLERANCE_READS: a block that takes BT down with it (a late answer spoiling the next
# request) has to be dropped before the manager gives up and reconnects, or it would loop.
BLOCK_MAX_FAILURES = 2

Block = tuple[int, int, int, int]  # group (two ints), first unit, unit count
BlockKey = tuple[int, int, int]  # group (two ints), a channel's first unit


def plan_blocks(
    groups: dict[tuple[int, int], set[tuple[int, int]]], max_units: int, fetch_max_blocks: bool
) -> dict[BlockKey, Block]:
    """Map each (first unit, unit count) span of a group to the block that covers it.

    Only touching spans merge, unless fetch_max_blocks: then gaps are read too. A block never spans
    more than max_units. A span with no neighbour stays out of the plan (a single read).
    """
    plan: dict[BlockKey, Block] = {}
    for (a, b), spans in groups.items():
        runs: list[list[tuple[int, int]]] = []
        end = 0
        for first, size in sorted(spans):
            apart = first > end and not fetch_max_blocks
            if not runs or apart or max(end, first + size) - runs[-1][0][0] > max_units:
                runs.append([])
                end = first + size
            end = max(end, first + size)
            runs[-1].append((first, size))
        for run in runs:
            if len(run) > 1:
                start = run[0][0]
                block = (a, b, start, max(first + size for first, size in run) - start)
                plan.update({(a, b, first): block for first, _ in run})
    return plan


class BlockReads:
    """The block plan and each block's failures in a row. Reset on connect."""

    def __init__(self) -> None:
        self._plan: dict[BlockKey, Block] = {}
        self._failures: dict[Block, int] = {}

    def replan(self, plan: dict[BlockKey, Block]) -> None:
        self._plan = plan
        self._failures = {}

    def block_for(self, key: BlockKey) -> Block | None:
        """The block to read this channel from. None: no block, or the block is off."""
        block = self._plan.get(key)
        if block is None or self._failures.get(block, 0) >= BLOCK_MAX_FAILURES:
            return None
        return block

    @staticmethod
    def part(got: Any, block: Block, first: int, size: int) -> Any:
        """A channel's units out of its block's result in this read(), or the block's exception."""
        if isinstance(got, Exception):
            return got
        start = first - block[2]
        return got[start:start + size]

    def settle(self, blocks: dict[Block, Any]) -> list[tuple[Block, int]]:
        """Count each block's result for this read(). Returns the failed blocks now off, with their count."""
        off: list[tuple[Block, int]] = []
        for block, got in blocks.items():
            if not isinstance(got, Exception):
                self._failures.pop(block, None)
                continue
            failures = self._failures[block] = self._failures.get(block, 0) + 1
            if failures >= BLOCK_MAX_FAILURES:
                off.append((block, failures))
        return off
