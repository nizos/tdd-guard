"""Integration tests for tests that fail outside the call phase."""

from .helpers import assert_json_file_exists, load_test_results


def recorded_tests(pytester):
    data = load_test_results(assert_json_file_exists(pytester.path))
    return {t["name"]: t for m in data["testModules"] for t in m["tests"]}


class TestFixtureErrors:

    def test_fixture_setup_error_is_recorded_as_failed(self, pytester):
        """A fixture that raises must not leave the test out of test.json."""
        pytester.makepyfile("""
            import pytest

            @pytest.fixture
            def broken():
                raise RuntimeError("fixture blew up")

            def test_ok():
                assert True

            def test_uses_fixture(broken):
                assert True
        """)

        result = pytester.runpytest()
        result.assert_outcomes(passed=1, errors=1)

        tests = recorded_tests(pytester)
        assert tests["test_ok"]["state"] == "passed"
        assert tests["test_uses_fixture"]["state"] == "failed"
        assert "fixture blew up" in tests["test_uses_fixture"]["errors"][0]["message"]

    def test_fixture_teardown_error_marks_test_failed_once(self, pytester):
        """A passing test whose fixture teardown raises is one failed entry."""
        pytester.makepyfile("""
            import pytest

            @pytest.fixture
            def leaky():
                yield
                raise RuntimeError("teardown blew up")

            def test_uses_fixture(leaky):
                assert True
        """)

        result = pytester.runpytest()
        result.assert_outcomes(passed=1, errors=1)

        data = load_test_results(assert_json_file_exists(pytester.path))
        entries = [t for m in data["testModules"] for t in m["tests"]]
        assert len(entries) == 1
        assert entries[0]["state"] == "failed"
        assert "teardown blew up" in entries[0]["errors"][0]["message"]

    def test_test_skipped_in_setup_is_not_recorded_as_failed(self, pytester):
        """Skipped tests keep their existing behavior."""
        pytester.makepyfile("""
            import pytest

            @pytest.mark.skip(reason="not now")
            def test_skipped():
                assert False

            def test_ok():
                assert True
        """)

        result = pytester.runpytest()
        result.assert_outcomes(passed=1, skipped=1)

        tests = recorded_tests(pytester)
        assert tests["test_ok"]["state"] == "passed"
        assert "test_skipped" not in tests or tests["test_skipped"]["state"] == "skipped"
