"""The block planner and failure counts shared by the Modbus and S7 adapters."""

import config
from adapters import modbus as modbus_adapter
from adapters import s7 as s7_adapter
from adapters.block_plan import BLOCK_MAX_FAILURES, BlockReads, plan_blocks


def test_a_bad_block_is_dropped_before_the_manager_reconnects():
    assert BLOCK_MAX_FAILURES < config.STALE_TOLERANCE_READS


def test_both_adapters_use_the_one_failure_limit():
    assert modbus_adapter._BLOCK_MAX_FAILURES is BLOCK_MAX_FAILURES
    assert s7_adapter._BLOCK_MAX_FAILURES is BLOCK_MAX_FAILURES


def test_touching_spans_merge_and_a_lone_span_stays_single():
    plan = plan_blocks({(3, 1): {(0, 2), (2, 1), (10, 1)}}, 100, False)
    assert plan == {(3, 1, 0): (3, 1, 0, 3), (3, 1, 2): (3, 1, 0, 3)}


def test_gaps_are_read_only_with_fetch_max_blocks():
    groups = {(6, 2): {(0, 2), (10, 4)}}
    assert plan_blocks(groups, 100, False) == {}
    assert plan_blocks(groups, 100, True) == {(6, 2, 0): (6, 2, 0, 14), (6, 2, 10): (6, 2, 0, 14)}


def test_a_block_never_spans_more_than_max_units():
    plan = plan_blocks({(6, 2): {(0, 4), (4, 4), (8, 4)}}, 8, True)
    assert plan == {(6, 2, 0): (6, 2, 0, 8), (6, 2, 4): (6, 2, 0, 8)}


def test_groups_never_merge_with_each_other():
    plan = plan_blocks({(3, 1): {(0, 1)}, (3, 2): {(1, 1)}}, 100, True)
    assert plan == {}


def test_a_block_is_off_after_the_limit_and_back_on_replan():
    reads = BlockReads()
    block = (3, 1, 0, 3)
    reads.replan({(3, 1, 0): block, (3, 1, 2): block})
    for n in range(1, BLOCK_MAX_FAILURES + 1):
        assert reads.block_for((3, 1, 2)) == block
        off = reads.settle({block: IOError("timeout")})
        assert off == ([(block, n)] if n >= BLOCK_MAX_FAILURES else [])
    assert reads.block_for((3, 1, 0)) is None
    reads.replan({(3, 1, 0): block})
    assert reads.block_for((3, 1, 0)) == block


def test_a_good_read_clears_the_failure_count():
    reads = BlockReads()
    block = (6, 2, 0, 8)
    reads.replan({(6, 2, 0): block})
    for _ in range(BLOCK_MAX_FAILURES - 1):
        reads.settle({block: IOError("timeout")})
    reads.settle({block: bytearray(8)})
    reads.settle({block: IOError("timeout")})
    assert reads.block_for((6, 2, 0)) == block


def test_part_slices_the_channel_or_passes_the_failure():
    block = (6, 2, 10, 6)
    assert BlockReads.part(bytearray(b"abcdef"), block, 12, 4) == bytearray(b"cdef")
    exc = IOError("refused")
    assert BlockReads.part(exc, block, 12, 4) is exc
