"""Offline installer behavior with the real filesystem and a fake compiler."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from calendar_setup import _compiler_command, find_data_paths, prepare_calendar, validate_data_path


class CalendarSetupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="calendar install ")
        self.addCleanup(self.temporary.cleanup)
        # Windows can supply an 8.3 temporary path (RUNNER~1). The helper
        # returns resolved native paths, so keep fixture expectations canonical.
        self.root = Path(self.temporary.name).resolve()
        self.package = self.root / "Account package"
        (self.package / "mql5").mkdir(parents=True)
        self.source = self.package / "mql5" / "HashiCalendar.mq5"
        self.source.write_bytes((Path(__file__).resolve().parents[1] / "mql5" / "HashiCalendar.mq5").read_bytes())
        self.terminal = self.root / "Broker MT5 é" / "terminal64.exe"
        self.terminal.parent.mkdir()
        self.terminal.write_bytes(b"fixture terminal, never executed")
        self.compiler = self.terminal.parent / "metaeditor64.exe"
        self.compiler.write_bytes(b"fixture compiler, never executed")
        self.roaming = self.root / "Roaming user"
        self.data = self.roaming / "MetaQuotes" / "Terminal" / "exact-install"
        self.make_data(self.data, self.terminal.parent)
        self.calls = []

    def make_data(self, directory, origin):
        (directory / "MQL5").mkdir(parents=True)
        (directory / "origin.txt").write_text(str(origin), encoding="utf-16")

    def compile(self, arguments, **options):
        self.calls.append((arguments, options))
        self.assertEqual(options["executable"], str(self.compiler))
        self.assertFalse(options["shell"])
        source = Path(options["cwd"]) / "HashiCalendar.mq5"
        if isinstance(arguments, str):
            self.assertEqual(arguments, f'"{self.compiler}" /compile:"{source}" /log')
        else:
            self.assertEqual(arguments, [str(self.compiler), "/compile:" + str(source), "/log"])
        self.assertEqual(source.name, "HashiCalendar.mq5")
        self.assertEqual(source.read_bytes(), self.source.read_bytes())
        self.assertFalse(source.with_suffix(".ex5").exists())
        source.with_suffix(".ex5").write_bytes(b"compiled offline fixture")
        source.with_suffix(".log").write_text(str(source) + " : information: Result: 0 errors, 0 warnings\n", encoding="utf-16")
        # Native MetaEditor commonly returns the number of files compiled.
        return subprocess.CompletedProcess(arguments, 1)

    def prepare(self, **overrides):
        return prepare_calendar(self.package, self.terminal, self.data, run_compiler=overrides.pop("run_compiler", self.compile), **overrides)

    def test_windows_compiler_switch_quotes_only_the_path_value(self):
        compiler = r"C:\Program Files\Broker MT5 é\metaeditor64.exe"
        source = r"C:\Users\Hashi Trader\Local Temp\HashiCalendar.mq5"
        self.assertEqual(_compiler_command(compiler, source, windows=True),
                         '"C:\\Program Files\\Broker MT5 é\\metaeditor64.exe" /compile:"C:\\Users\\Hashi Trader\\Local Temp\\HashiCalendar.mq5" /log')
        for unsafe in ('bad"path', "bad\npath", "bad\x00path"):
            with self.assertRaisesRegex(ValueError, "quotes or control"):
                _compiler_command(compiler, unsafe, windows=True)

    def test_discovery_retains_only_exact_origin_and_leaves_ambiguity_to_owner(self):
        self.make_data(self.data.parent / "other-broker", self.root / "other terminal")
        self.assertEqual(find_data_paths(self.terminal, self.roaming), [str(self.data)])
        duplicate = self.data.parent / "second-exact-folder"
        self.make_data(duplicate, self.terminal.parent)
        self.assertEqual(set(find_data_paths(self.terminal, self.roaming)), {str(self.data), str(duplicate)})
        with self.assertRaisesRegex(ValueError, "different MT5"):
            validate_data_path(self.terminal, self.data.parent / "other-broker")
        self.assertEqual(self.calls, [])

    def test_portable_selection_is_bound_to_the_exact_installation(self):
        (self.terminal.parent / "MQL5").mkdir()
        self.assertEqual(find_data_paths(self.terminal, self.roaming, portable=True), [str(self.terminal.parent)])
        self.assertEqual(validate_data_path(self.terminal, self.terminal.parent, portable=True), self.terminal.parent)
        with self.assertRaisesRegex(ValueError, "portable data folder"):
            validate_data_path(self.terminal, self.data, portable=True)

    def test_fresh_artifact_and_log_install_without_changing_terminal_settings(self):
        settings = self.data / "common.ini"
        settings.write_text("untouched-account-and-chart-settings")
        prepared = self.prepare()
        target = self.data / "MQL5" / "Experts" / Path(prepared["expert_name"].replace("\\", "/")).parent
        self.assertEqual((target / "HashiCalendar.mq5").read_bytes(), self.source.read_bytes())
        self.assertEqual((target / "HashiCalendar.ex5").read_bytes(), b"compiled offline fixture")
        self.assertEqual(settings.read_text(), "untouched-account-and-chart-settings")
        self.assertFalse(prepared["already_prepared"])
        self.assertEqual(len(self.calls), 1)
        self.assertTrue(self.prepare()["already_prepared"])
        self.assertEqual(len(self.calls), 1, "a verified attached exporter is not recompiled or replaced")
        self.source.write_text(self.source.read_text() + "\n// next source revision\n")
        next_version = self.prepare()
        self.assertNotEqual(next_version["expert_name"], prepared["expert_name"])
        self.assertEqual((target / "HashiCalendar.ex5").read_bytes(), b"compiled offline fixture")

    def test_success_exit_alone_cannot_reuse_stale_binary_or_compiler_log(self):
        self.source.with_suffix(".ex5").write_bytes(b"stale binary")
        self.source.with_suffix(".log").write_text("HashiCalendar.mq5: Result: 0 errors, 0 warnings")
        with self.assertRaisesRegex(ValueError, "did not compile"):
            self.prepare(run_compiler=lambda args, **kwargs: subprocess.CompletedProcess(args, 0))
        self.assertFalse((self.data / "MQL5" / "Experts" / "HashiBot").exists())
        self.assertEqual(self.source.with_suffix(".ex5").read_bytes(), b"stale binary")

    def test_failed_compile_and_missing_editor_preserve_installed_state(self):
        def errors(arguments, **options):
            source = Path(options["cwd"]) / "HashiCalendar.mq5"
            source.with_suffix(".ex5").write_bytes(b"must not be accepted")
            source.with_suffix(".log").write_text("HashiCalendar.mq5: Result: 2 errors, 0 warnings")
            return subprocess.CompletedProcess(arguments, 0)
        with self.assertRaisesRegex(ValueError, "did not compile"):
            self.prepare(run_compiler=errors)
        self.assertTrue((self.package / "calendar-compile.log").is_file())
        self.assertFalse((self.data / "MQL5" / "Experts" / "HashiBot").exists())
        self.compiler.unlink()
        with self.assertRaisesRegex(ValueError, "MetaEditor is missing"):
            self.prepare()

    def test_changed_existing_exporter_is_not_overwritten(self):
        prepared = self.prepare()
        target = self.data / "MQL5" / "Experts" / Path(prepared["expert_name"].replace("\\", "/")).parent
        (target / "HashiCalendar.ex5").write_bytes(b"changed outside installer")
        with self.assertRaisesRegex(ValueError, "preserved"):
            self.prepare()
        self.assertEqual((target / "HashiCalendar.ex5").read_bytes(), b"changed outside installer")


if __name__ == "__main__":
    unittest.main()
