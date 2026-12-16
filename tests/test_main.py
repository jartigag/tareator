import csv
import importlib
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from io import StringIO
from pathlib import Path
from unittest.mock import MagicMock, patch

PROJECT_ROOT = Path(__file__).resolve().parents[1]
NOW = datetime(2026, 12, 8, 10, 30, 0)


def load_main():
    """Importa tareator.__main__ sin ejecutar el bucle interactivo."""
    return importlib.import_module("tareator.__main__")


def capture(function, *args, **kwargs):
    output = StringIO()
    with redirect_stdout(output):
        result = function(*args, **kwargs)
    return result, output.getvalue()


class MainModuleTestCase(unittest.TestCase):
    def setUp(self):
        self.main = load_main()
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.tasks_file = Path(self.directory.name) / "tasks.todotxt"
        self.register_file = Path(self.directory.name) / "register.tasks.csv"
        for name, value in (
            ("tasks_file", str(self.tasks_file)),
            ("register_file", str(self.register_file)),
        ):
            patcher = patch.object(self.main, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def register_rows(self):
        with self.register_file.open(newline="", encoding="utf-8") as file:
            return list(csv.reader(file))


class InitTests(MainModuleTestCase):
    def init(self, *arguments):
        with patch.object(sys, "argv", ["tareator", str(self.tasks_file), *arguments]):
            return self.main.init()

    def test_creates_files_and_registers_the_opening(self):
        marks, silent, publisher = self.init()

        self.assertEqual(marks, {"done": "[x]", "wip": "[/]", "to-do": "[ ]"})
        self.assertFalse(silent)
        self.assertEqual(publisher, "register2shptime")
        self.assertTrue(self.tasks_file.exists())
        self.assertEqual(self.register_rows()[0][1], "--open tareator--")

    def test_silent_flag_skips_the_opening_marker(self):
        for flag in ("-s", "--silent"):
            with self.subTest(flag=flag):
                self.register_file.unlink(missing_ok=True)

                _, silent, _ = self.init(flag)

                self.assertTrue(silent)
                self.assertEqual(self.register_file.read_text(encoding="utf-8"), "")

    def test_publisher_and_silent_flag_in_any_order(self):
        _, silent, publisher = self.init("register2echo", "--silent")
        self.assertEqual((silent, publisher), (True, "register2echo"))

        _, silent, publisher = self.init("-s", "register2echo")
        self.assertEqual((silent, publisher), (True, "register2echo"))


class HelpMessagesTests(MainModuleTestCase):
    def test_short_help_mentions_the_publisher_and_hh(self):
        _, output = capture(self.main.help_msg, "register2echo")

        self.assertIn("register2echo", output)
        self.assertIn("'hh'", output)

    def test_help_shows_tasks_without_prefix_and_actions_with_star(self):
        _, output = capture(self.main.help_msg, "register2echo")
        plain = re.sub(r"\x1b\[[0-9;]*m", "", output)  # sin negritas ANSI

        self.assertRegex(plain, r"una tarea pendiente +añade .* a la lista de tareas")
        self.assertRegex(plain, r"\*lo que acabo de hacer +añade .* al registro de acciones")

    def test_detailed_help_mentions_version_and_all_command_groups(self):
        _, output = capture(self.main.hhelp_msg, "register2echo")

        self.assertIn(f"tareator v{self.main.__version__}", output)
        for title in ("COMANDOS BÁSICOS", "COMANDOS DE TIMETRACKER", "COMANDOS AVANZADOS"):
            self.assertIn(title, output)


class WriteRegisterFileTests(MainModuleTestCase):
    def test_appends_timestamp_and_action_as_csv(self):
        self.main.write_register_file("[+] con, coma", NOW)
        self.main.write_register_file("segunda", NOW)

        self.assertEqual(
            self.register_rows(),
            [
                ["2026-12-08T10:30:00", "[+] con, coma"],
                ["2026-12-08T10:30:00", "segunda"],
            ],
        )


class ConfirmActionTests(MainModuleTestCase):
    def confirm(self, answer):
        tasks = MagicMock()
        with patch.object(self.main, "t", tasks, create=True), \
                patch("builtins.input", return_value=answer):
            result, output = capture(self.main.confirm_action, "informe", NOW)
        return result, output, tasks

    def test_yes_answers_register_the_action(self):
        for answer in ("", "s", "S", "si", "y", "Yes"):
            with self.subTest(answer=answer):
                result, output, tasks = self.confirm(answer)

                self.assertEqual(result, "[+] informe")
                self.assertIn("has registrado 'informe' a las 10:30:00", output)
                tasks.read_tasks_file.assert_called_once_with()

    def test_other_answers_discard_the_action(self):
        result, output, _ = self.confirm("n")

        self.assertIs(result, False)
        self.assertIn("no añadido", output)


class ParseCharsTests(MainModuleTestCase):
    def make_tasks(self, content=""):
        self.tasks_file.write_text(content, encoding="utf-8")
        with redirect_stdout(StringIO()):
            return self.main.Tasks(str(self.tasks_file), {"done": "[x]", "wip": "[/]", "to-do": "[ ]"})

    def parse(self, option, tasks):
        # parse_chars y confirm_action usan las globales `now` y `t` del bucle principal
        with patch.object(self.main, "now", NOW, create=True), \
                patch.object(self.main, "t", tasks, create=True), \
                patch("builtins.input", return_value="s"):
            return capture(self.main.parse_chars, option, tasks)

    def test_plain_text_adds_a_task(self):
        tasks = self.make_tasks()

        action, _ = self.parse("  nueva tarea ", tasks)

        self.assertIs(action, False)
        self.assertEqual(self.tasks_file.read_text(encoding="utf-8"), "nueva tarea\n")

    def test_star_registers_a_confirmed_action(self):
        tasks = self.make_tasks()

        action, _ = self.parse("*  revisar informe ", tasks)

        self.assertEqual(action, "[+] revisar informe")
        self.assertEqual(self.tasks_file.read_text(encoding="utf-8"), "")

    def test_lone_star_only_reloads_the_list(self):
        tasks = self.make_tasks("una\n")

        with patch("builtins.input") as prompt:
            action, output = self.parse("* ", tasks)

        self.assertIs(action, False)
        prompt.assert_not_called()
        self.assertIn("una", output)

    def test_dot_number_marks_a_task_as_in_progress(self):
        tasks = self.make_tasks("una\n")

        action, output = self.parse(".0", tasks)

        self.assertEqual(action, "[/] una")
        self.assertIn("como en progreso", output)

    def test_dot_with_invalid_numbers_reports_an_error(self):
        tasks = self.make_tasks("una\n")

        for option in (".5", ".x", "."):
            with self.subTest(option=option):
                action, output = self.parse(option, tasks)

                self.assertIs(action, False)
                self.assertIn("número inválido", output)

    def test_hash_adds_a_heading_to_the_tasks_file(self):
        tasks = self.make_tasks("una\n")

        action, _ = self.parse("#proyecto", tasks)

        self.assertIs(action, False)
        self.assertIn("## proyecto", self.tasks_file.read_text(encoding="utf-8"))


class CliProcessTests(unittest.TestCase):
    def run_cli(self, arguments, text):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text("Primera\nSegunda\n", encoding="utf-8")
            process = subprocess.run(
                [sys.executable, "-m", "tareator", str(tasks_file), *arguments],
                input=text,
                text=True,
                capture_output=True,
                cwd=PROJECT_ROOT,
                check=True,
                timeout=30,
            )
            with (Path(directory) / "register.tasks.csv").open(encoding="utf-8") as file:
                rows = list(csv.reader(file))
            return process.stdout, rows, tasks_file.read_text(encoding="utf-8")

    def test_help_commands(self):
        stdout, _, _ = self.run_cli([], "h\nhh\n")

        self.assertIn("responde interactivamente", stdout)
        self.assertIn("COMANDOS AVANZADOS", stdout)

    def test_invalid_task_number_is_reported(self):
        stdout, _, _ = self.run_cli([], "9\n")

        self.assertIn("número inválido", stdout)

    def test_blank_input_reloads_the_list(self):
        stdout, _, _ = self.run_cli([], "\n")

        self.assertGreaterEqual(stdout.count("TAREATOR: lista"), 2)

    def test_registro_prints_the_actions_written_so_far(self):
        stdout, _, _ = self.run_cli([], "1\n/registro\n")

        self.assertIn("[x] ", stdout)

    def test_session_is_bracketed_by_open_and_close_markers(self):
        _, rows, _ = self.run_cli([], "")

        self.assertEqual([row[1] for row in rows], ["--open tareator--", "--close tareator--"])

    def test_silent_flag_writes_no_markers(self):
        _, rows, _ = self.run_cli(["--silent"], "")

        self.assertEqual(rows, [])

    def test_plain_text_adds_a_task_and_star_registers_an_action(self):
        stdout, rows, tasks_text = self.run_cli([], "Nueva tarea\n*Hecho algo\ns\n")

        self.assertIn("Nueva tarea", tasks_text)
        self.assertNotIn("Hecho algo", tasks_text)
        self.assertIn("[+] Hecho algo", [row[1] for row in rows])
        self.assertIn("has registrado 'Hecho algo'", stdout)

    def test_hash_appends_a_heading_to_the_tasks_file(self):
        _, _, tasks_text = self.run_cli([], "#proyecto\n")

        self.assertTrue(tasks_text.endswith("\n## proyecto\n"))


if __name__ == "__main__":
    unittest.main()
