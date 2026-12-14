import csv
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from io import StringIO
from pathlib import Path
from unittest.mock import MagicMock, patch

from tareator import commands
from tareator.tasks import Tasks

MARKS = {"done": "[x]", "wip": "[/]", "to-do": "[ ]"}
NOW = datetime(2026, 12, 8, 10, 30, 0)


def capture(function, *args, **kwargs):
    """Ejecuta function silenciando stdout; devuelve la salida impresa."""
    output = StringIO()
    with redirect_stdout(output):
        function(*args, **kwargs)
    return output.getvalue()


def write_register(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerows(rows)


class TimetrackerCommandsTextTests(unittest.TestCase):
    def test_help_text_lists_every_command_and_the_publisher(self):
        text = commands.timetracker_commands("register2echo")

        for command in commands.commands_list:
            self.assertIn(command, text)
        self.assertIn("register2echo", text)


class ParseCommandsTests(unittest.TestCase):
    def test_commit_delegates_to_edit_commit(self):
        with patch.object(commands, "edit_commit") as edit_commit:
            commands.parse_commands("/commit", NOW, None, "r.csv", "register2echo")

        edit_commit.assert_called_once_with(NOW, "r.csv", "register2echo")

    def test_intervals_opens_the_template_in_the_editor(self):
        with patch.object(commands, "system") as system:
            commands.parse_commands("/intervalos", NOW, None, "r.csv", "x")

        system.assert_called_once_with("editor intervals.template")

    def test_registro_clear_and_deshacer_delegate_to_their_functions(self):
        tasks = object()
        with patch.object(commands, "print_register") as print_register, \
                patch.object(commands, "clear_dones") as clear_dones, \
                patch.object(commands, "undo") as undo:
            commands.parse_commands("/registro", NOW, tasks, "r.csv", "x")
            commands.parse_commands("/clear", NOW, tasks, "r.csv", "x")
            commands.parse_commands("/deshacer", NOW, tasks, "r.csv", "x")

        print_register.assert_called_once_with("r.csv")
        clear_dones.assert_called_once_with(tasks)
        undo.assert_called_once_with("r.csv")

    def test_unknown_command_does_nothing(self):
        with patch.object(commands, "system") as system:
            commands.parse_commands("/otro", NOW, None, "r.csv", "x")

        system.assert_not_called()


class PrintRegisterTests(unittest.TestCase):
    def test_prints_only_actions_after_the_last_commit_marker(self):
        with tempfile.TemporaryDirectory() as directory:
            register = Path(directory) / "register.csv"
            write_register(
                register,
                [
                    ["2026-12-08T09:00:00", "[+] antigua"],
                    ["2026-12-08T09:30:00", "--committed until here--"],
                    ["2026-12-08T10:00:00", "--open tareator--"],
                    ["2026-12-08T10:05:00", "[+] primera"],
                    ["2026-12-08T10:10:00", "[+] segunda"],
                    ["2026-12-08T10:15:00", "--close tareator--"],
                ],
            )

            output = capture(commands.print_register, str(register))

        self.assertEqual(
            output.splitlines(),
            [
                "2026-12-08T10:05:00,[+] primera",
                "2026-12-08T10:10:00,[+] segunda",
            ],
        )

    def test_prints_everything_when_there_is_no_commit_marker(self):
        with tempfile.TemporaryDirectory() as directory:
            register = Path(directory) / "register.csv"
            write_register(register, [["2026-12-08T10:05:00", "[+] única"]])

            output = capture(commands.print_register, str(register))

        self.assertEqual(output, "2026-12-08T10:05:00,[+] única\n")


class ClearDonesTests(unittest.TestCase):
    def test_removes_done_tasks_in_both_formats(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tasks.todotxt"
            path.write_text(
                "x 2026-12-01 hecha\n  x otra hecha\npendiente\n- [x] md hecha\n- [ ] md pendiente\n",
                encoding="utf-8",
            )
            with redirect_stdout(StringIO()):
                tasks = Tasks(str(path), MARKS)

            output = capture(commands.clear_dones, tasks)

            self.assertEqual(
                path.read_text(encoding="utf-8"),
                "pendiente\n- [ ] md pendiente\n",
            )
            self.assertIn("has limpiado las tareas completadas", output)


class UndoTests(unittest.TestCase):
    def run_undo(self, answer):
        with tempfile.TemporaryDirectory() as directory:
            register = Path(directory) / "register.csv"
            write_register(
                register,
                [
                    ["2026-12-08T18:00:00", "[+] Primera"],
                    ["2026-12-08T18:05:00", "[+] Segunda"],
                ],
            )
            with patch("builtins.input", return_value=answer) as prompt:
                output = capture(commands.undo, str(register))
            return register.read_text(encoding="utf-8"), output, prompt

    def test_confirmed_undo_removes_the_last_line(self):
        content, output, prompt = self.run_undo("s")

        self.assertEqual(content, "2026-12-08T18:00:00,[+] Primera\n")
        self.assertIn("has eliminado la última acción", output)
        self.assertIn("[+] Segunda", prompt.call_args.args[0])

    def test_empty_answer_counts_as_yes(self):
        content, _, _ = self.run_undo("")

        self.assertEqual(content, "2026-12-08T18:00:00,[+] Primera\n")

    def test_rejected_undo_keeps_the_register(self):
        content, output, _ = self.run_undo("n")

        self.assertEqual(content.count("\n"), 2)
        self.assertIn("no eliminada", output)


class CompleteCommandsTests(unittest.TestCase):
    def test_completer_filters_by_prefix_and_input_is_returned(self):
        readline = MagicMock()
        with patch.dict("sys.modules", {"readline": readline}), \
                patch("builtins.input", return_value="/clear") as prompt:
            result = commands.complete_commands(commands.commands_list)

        completer = readline.set_completer.call_args.args[0]
        self.assertEqual(result, "/clear")
        self.assertEqual(prompt.call_args.args, (">> ",))
        self.assertEqual(completer("/c", 0), "/commit")
        self.assertEqual(completer("/c", 1), "/clear")
        self.assertIsNone(completer("/c", 2))
        readline.set_completer_delims.assert_called_once_with("")


if __name__ == "__main__":
    unittest.main()
