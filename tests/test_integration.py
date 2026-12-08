import csv
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class TareatorCliIntegrationTests(unittest.TestCase):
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
            tasks_file.write_text("Primera tarea\nSegunda tarea\n", encoding="utf-8")

            process = self.run_cli(tasks_file, ".0\n.1\n")

            tasks_text = tasks_file.read_text(encoding="utf-8")
            self.assertIn("Primera tarea", tasks_text)
            self.assertIn("[/] Segunda tarea", tasks_text)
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
                actions = [
                    [
                        datetime(2026, 12, 8, 10, 7, 0),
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
