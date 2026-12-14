import csv
from contextlib import redirect_stdout
from io import StringIO
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime, time
from pathlib import Path
from unittest.mock import patch


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class TareatorCliIntegrationTests(unittest.TestCase):
    def test_todotxt_sort_orders_raw_task_lines_case_insensitively(self):
        from tareator.tasks import todotxt_sort

        lines = [
            "x 2026-12-10 🛒 cosa1",
            "(B) tarea1",
            "(A) 🛒 cosa2",
            "(C) tarea2",
        ]

        self.assertEqual(
            todotxt_sort(lines),
            [
                "(A) 🛒 cosa2",
                "(B) tarea1",
                "(C) tarea2",
                "x 2026-12-10 🛒 cosa1",
            ],
        )

    def test_todotxt_sort_preserves_input_order_for_case_insensitive_ties(self):
        from tareator.tasks import todotxt_sort

        lines = ["(A) tarea1", "(A) TAREA1"]

        self.assertEqual(todotxt_sort(lines), lines)

    def test_cli_prints_sorted_tasks_with_new_indexes(self):
        from tareator.tasks import Tasks

        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tareas.todotxt"
            tasks_file.write_text(
                "(B) tarea1\n(A) 🛒 cosa2\nx 2026-12-10 🛒 cosa1\n",
                encoding="utf-8",
            )
            marks = {"done": "[x]", "wip": "[/]", "to-do": "[ ]"}
            output = StringIO()

            with redirect_stdout(output):
                tasks = Tasks(str(tasks_file), marks)

            printed_tasks = [
                line for line in output.getvalue().splitlines()
                if line and line[0].isdigit() and ".[" in line
            ]

        self.assertEqual(
            printed_tasks,
            ["0.[ ] (A) 🛒 cosa2", "1.[ ] (B) tarea1", "2.[x] 🛒 cosa1"],
        )
        self.assertEqual(
            [task["task"] for task in tasks.tasks],
            ["(B) tarea1", "(A) 🛒 cosa2", "🛒 cosa1"],
        )

    def test_markdown_tasks_ignore_other_lines_and_preserve_document(self):
        from tareator.tasks import Tasks

        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "README.md"
            tasks_file.write_text(
                "# Título\nTexto que no es tarea\n- [ ] tarea2\n- [ ] tarea1\n",
                encoding="utf-8",
            )
            marks = {"done": "[x]", "wip": "[/]", "to-do": "[ ]"}
            output = StringIO()

            with redirect_stdout(output):
                tasks = Tasks(str(tasks_file), marks)
                tasks.mark_as_done(0, datetime(2026, 12, 11, 12, 0))
                tasks.add_task("tarea3")

            lines = tasks_file.read_text(encoding="utf-8").splitlines()

        self.assertEqual(
            [task["task"] for task in tasks.tasks],
            ["tarea2", "tarea1", "tarea3"],
        )
        self.assertEqual(
            lines,
            [
                "# Título",
                "Texto que no es tarea",
                "- [ ] tarea2",
                "- [x] tarea1",
                "- [ ] tarea3",
            ],
        )

    def test_cli_selection_uses_sorted_index_without_reordering_file(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tareas.todotxt"
            tasks_file.write_text(
                "(B) tarea1\n(A) 🛒 cosa2\nx 2026-12-10 🛒 cosa1\n",
                encoding="utf-8",
            )

            process = self.run_cli(tasks_file, "0\n")
            saved_lines = tasks_file.read_text(encoding="utf-8").splitlines()

        self.assertEqual(saved_lines[0], "(B) tarea1")
        self.assertTrue(saved_lines[1].startswith("x "))
        self.assertIn("(A) 🛒 cosa2", saved_lines[1])
        self.assertTrue(saved_lines[2].startswith("x "))
        self.assertIn("🛒 cosa1", saved_lines[2])
        self.assertIn("has marcado", process.stdout)
        self.assertIn("como hecha", process.stdout)

    def run_cli(self, tasks_file, input_text):
        with tempfile.TemporaryDirectory() as shim_directory:
            Path(shim_directory, "readline.py").write_text(
                "def set_completer(*args): pass\n"
                "def parse_and_bind(*args): pass\n"
                "def set_completer_delims(*args): pass\n",
                encoding="utf-8",
            )
            environment = os.environ.copy()
            environment["PYTHONPATH"] = os.pathsep.join(
                filter(
                    None,
                    [shim_directory, str(PROJECT_ROOT), environment.get("PYTHONPATH")],
                )
            )
            environment["PYTHONIOENCODING"] = "utf-8"
            environment["PYTHONUTF8"] = "1"
            process = subprocess.run(
                [sys.executable, "-m", "tareator", str(tasks_file), "--silent"],
                cwd=PROJECT_ROOT,
                env=environment,
                input=input_text,
                text=True,
                capture_output=True,
                check=True,
            )
            return process

    def test_add_task_and_mark_it_done(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text("", encoding="utf-8")

            self.run_cli(tasks_file, "*Escribir pruebas\n0\n")

            tasks_text = tasks_file.read_text(encoding="utf-8")
            self.assertIn("x ", tasks_text)
            self.assertIn("Escribir pruebas", tasks_text)

    def test_wip_tasks_keep_only_one_task_in_progress(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text("Segunda tarea\nPrimera tarea\n", encoding="utf-8")

            process = self.run_cli(tasks_file, ".0\n.1\n")

            tasks_text = tasks_file.read_text(encoding="utf-8")
            self.assertIn("[/] Segunda tarea", tasks_text)
            self.assertIn("Primera tarea", tasks_text)
            self.assertNotIn("[/] Primera tarea", tasks_text)
            self.assertIn("has marcado 'Segunda tarea' como en progreso", process.stdout)

    def test_confirmed_action_is_written_to_the_register(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text("", encoding="utf-8")

            process = self.run_cli(tasks_file, "Revisar informe #clientes\ns\n")

            register_file = Path(directory) / "register.tasks.csv"
            self.assertTrue(register_file.exists())
            with register_file.open(newline="", encoding="utf-8") as file:
                rows = list(csv.reader(file))

            self.assertTrue(
                any(row[1] == "[+] Revisar informe #clientes" for row in rows)
            )
            self.assertIn("has registrado 'Revisar informe #clientes'", process.stdout)

    def test_clear_removes_done_tasks_but_keeps_pending_tasks(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text(
                "x 2026-12-08 Tarea hecha\nTarea pendiente\n- [x] Otra hecha\n",
                encoding="utf-8",
            )

            process = self.run_cli(tasks_file, "/clear\n")

            tasks_text = tasks_file.read_text(encoding="utf-8")
            self.assertIn("Tarea pendiente", tasks_text)
            self.assertNotIn("Tarea hecha", tasks_text)
            self.assertNotIn("Otra hecha", tasks_text)
            self.assertIn("has limpiado las tareas completadas", process.stdout)

    def test_undo_removes_the_last_register_action(self):
        with tempfile.TemporaryDirectory() as directory:
            tasks_file = Path(directory) / "tasks.todotxt"
            tasks_file.write_text("", encoding="utf-8")
            register_file = Path(directory) / "register.tasks.csv"
            with register_file.open("w", newline="", encoding="utf-8") as file:
                writer = csv.writer(file, lineterminator="\n")
                writer.writerow(["2026-12-08T18:00:00", "[+] Primera"])
                writer.writerow(["2026-12-08T18:05:00", "[+] Segunda"])

            process = self.run_cli(tasks_file, "/deshacer\ns\n")

            with register_file.open(newline="", encoding="utf-8") as file:
                rows = list(csv.reader(file))

            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0][1], "[+] Primera")
            self.assertIn("has eliminado la", process.stdout)


class TimetrackerIntegrationTests(unittest.TestCase):
    def test_alias_rounding_and_echo_commit_dump(self):
        from tareator.timetracker import alias_from_text, round_time, dump_commit

        self.assertEqual(alias_from_text("Escribir #tareator hoy"), "tareator")
        self.assertEqual(
            round_time(datetime(2026, 12, 8, 9, 7, 0)).isoformat(),
            "2026-12-08T09:00:00",
        )
        self.assertEqual(
            round_time(datetime(2026, 12, 8, 9, 8, 1)).isoformat(),
            "2026-12-08T09:15:00",
        )

        with tempfile.TemporaryDirectory() as directory:
            previous_directory = os.getcwd()
            os.chdir(directory)
            try:
                Path("intervals.template").write_text(
                    "09:00-13:30\n", encoding="utf-8"
                )
                # hoy: register2echo solo muestra la hora (HH:MM) para acciones de hoy
                actions = [
                    [
                        datetime.combine(date.today(), time(10, 7)),
                        "Revisar #tareator",
                    ]
                ]

                dump_commit(actions, "register2echo")

                commit_text = Path("commit.tmp").read_text(encoding="utf-8")
                self.assertIn(
                    'echo "Revisar #tareator from 09:00 to 13:30 #tareator"',
                    commit_text,
                )
            finally:
                os.chdir(previous_directory)

    def test_edit_commit_appends_marker_and_writes_pending_actions(self):
        from tareator.timetracker import edit_commit

        with tempfile.TemporaryDirectory() as directory:
            previous_directory = os.getcwd()
            os.chdir(directory)
            try:
                Path("intervals.template").write_text(
                    "09:00-13:30\n", encoding="utf-8"
                )
                register_file = Path("register.tasks.csv")
                with register_file.open("w", newline="", encoding="utf-8") as file:
                    writer = csv.writer(file, lineterminator="\n")
                    writer.writerow(
                        ["2026-12-08T10:07:00", "[+] Revisar #tareator"]
                    )

                with patch("tareator.timetracker.system"):
                    edit_commit(
                        datetime(2026, 12, 8, 18, 0, 0),
                        str(register_file),
                        "register2echo",
                    )

                with register_file.open(newline="", encoding="utf-8") as file:
                    rows = list(csv.reader(file))

                self.assertIn("--committed until here--", [row[1] for row in rows])
                commit_text = Path("commit.tmp").read_text(encoding="utf-8")
                self.assertIn("Revisar #tareator", commit_text)
            finally:
                os.chdir(previous_directory)


if __name__ == "__main__":
    unittest.main()
