import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime
from io import StringIO
from pathlib import Path

from tareator.tasks import Tasks, bold, green, red, todotxt_sort

MARKS = {"done": "[x]", "wip": "[/]", "to-do": "[ ]"}


def make_tasks(directory, name, content):
    """Crea un fichero de tareas y devuelve (ruta, Tasks, salida impresa)."""
    path = Path(directory) / name
    path.write_text(content, encoding="utf-8")
    output = StringIO()
    with redirect_stdout(output):
        tasks = Tasks(str(path), MARKS)
    return path, tasks, output.getvalue()


def quiet(function, *args, **kwargs):
    """Ejecuta function silenciando stdout; devuelve (resultado, salida)."""
    output = StringIO()
    with redirect_stdout(output):
        result = function(*args, **kwargs)
    return result, output.getvalue()


class ColorHelpersTests(unittest.TestCase):
    def test_color_helpers_wrap_text_in_ansi_sequences(self):
        self.assertEqual(bold("a"), "\033[1ma\033[0m")
        self.assertEqual(red("a"), "\033[1;31ma\033[0m")
        self.assertEqual(green("a"), "\033[1;32ma\033[0m")


class TodotxtSortTests(unittest.TestCase):
    def test_sort_with_custom_key_and_trailing_newlines(self):
        items = [("b", "Beta\r\n"), ("a", "alfa\n")]

        result = todotxt_sort(items, key=lambda item: item[1])

        self.assertEqual([name for name, _ in result], ["a", "b"])

    def test_sort_of_empty_list(self):
        self.assertEqual(todotxt_sort([]), [])


class ReadTasksFileTests(unittest.TestCase):
    def test_todotxt_statuses_dates_comments_and_blank_lines(self):
        content = (
            "\n"
            "# comentario\n"
            "[/] en curso\n"
            "[/]\n"
            "x 2026-12-10 hecha con fecha\n"
            "x hecha sin fecha\n"
            "x 2026-13-45 fecha imposible\n"
            "pendiente\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            _, tasks, output = make_tasks(directory, "t.todotxt", content)

        self.assertEqual(
            [(task["task"], task["status"]) for task in tasks.tasks],
            [
                ("en curso", "wip"),
                ("", "wip"),
                ("hecha con fecha", "done"),
                ("hecha sin fecha", "done"),
                ("2026-13-45 fecha imposible", "done"),
                ("pendiente", "to-do"),
            ],
        )
        self.assertIn("[[ TAREATOR: lista t.todotxt ]]", output)

    def test_markdown_mode_reads_only_checklist_items(self):
        content = (
            "# Título\n"
            "texto\n"
            "- [ ] pendiente\n"
            "- [/] en curso\n"
            "- [x] hecha\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            _, tasks, _ = make_tasks(directory, "README.md", content)

        self.assertTrue(tasks.markdown_mode)
        self.assertEqual(
            [(task["task"], task["status"]) for task in tasks.tasks],
            [("pendiente", "to-do"), ("en curso", "wip"), ("hecha", "done")],
        )

    def test_utf8_bom_is_ignored(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "bom.todotxt"
            path.write_bytes("\ufefftarea\n".encode("utf-8"))
            tasks, _ = quiet(Tasks, str(path), MARKS)

        self.assertEqual(tasks.tasks[0]["task"], "tarea")

    def test_displayed_indexes_follow_sorted_order(self):
        with tempfile.TemporaryDirectory() as directory:
            _, tasks, _ = make_tasks(directory, "t.todotxt", "b\nA\nc\n")

        self.assertEqual(tasks.displayed_task_indexes, [1, 0, 2])


class WriteTasksFileTests(unittest.TestCase):
    def test_todotxt_done_and_wip_are_written_with_markers(self):
        with tempfile.TemporaryDirectory() as directory:
            path, tasks, _ = make_tasks(directory, "t.todotxt", "uno\ndos\n")
            tasks.tasks[0]["status"] = "done"
            tasks.tasks[1]["status"] = "wip"

            tasks.write_tasks_file()

            self.assertEqual(
                path.read_text(encoding="utf-8"),
                f"x {date.today().isoformat()} uno\n[/] dos\n",
            )

    def test_markdown_keeps_indentation_and_appends_new_task(self):
        content = "# Título\n  - [ ] uno"
        with tempfile.TemporaryDirectory() as directory:
            path, tasks, _ = make_tasks(directory, "README.md", content)
            tasks.tasks[0]["status"] = "wip"

            tasks.write_tasks_file({"task": "nueva", "status": "", "title": ""})

            self.assertEqual(
                path.read_text(encoding="utf-8"),
                "# Título\n  - [/] uno\n- [ ] nueva\n",
            )

    def test_add_task_appends_a_plain_line_in_todotxt(self):
        with tempfile.TemporaryDirectory() as directory:
            path, tasks, _ = make_tasks(directory, "t.todotxt", "uno\n")

            quiet(tasks.add_task, "dos")

            self.assertEqual(path.read_text(encoding="utf-8"), "uno\ndos\n")
            self.assertEqual(len(tasks.tasks), 2)


class StatusChangeTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.now = datetime(2026, 12, 8, 10, 30, 0)

    def test_mark_as_done_returns_the_register_action(self):
        _, tasks, _ = make_tasks(self.directory.name, "t.todotxt", "uno\n")

        action, output = quiet(tasks.mark_as_done, 0, self.now)

        self.assertEqual(action, "[x] uno")
        self.assertIn("has marcado 'uno' como hecha a las 10:30:00", output)

    def test_mark_as_done_twice_reports_an_error(self):
        _, tasks, _ = make_tasks(
            self.directory.name, "t.todotxt", "x 2026-12-01 uno\n"
        )

        action, output = quiet(tasks.mark_as_done, 0, self.now)

        self.assertIs(action, False)
        self.assertIn("ya está marcada como hecha", output)

    def test_mark_as_wip_moves_the_previous_wip_back_to_pending(self):
        path, tasks, _ = make_tasks(
            self.directory.name, "t.todotxt", "[/] uno\ndos\n"
        )

        action, output = quiet(tasks.mark_as_wip, 1, self.now)

        self.assertEqual(action, "[/] dos")
        self.assertIn("como en progreso", output)
        self.assertEqual(path.read_text(encoding="utf-8"), "uno\n[/] dos\n")

    def test_mark_as_wip_on_a_wip_task_registers_the_action_again(self):
        _, tasks, _ = make_tasks(self.directory.name, "t.todotxt", "[/] uno\n")

        action, output = quiet(tasks.mark_as_wip, 0, self.now)

        self.assertEqual(action, "[/] uno")
        self.assertIn("ya estaba marcada como en progreso", output)

    def test_mark_as_wip_on_a_done_task_reports_an_error(self):
        _, tasks, _ = make_tasks(
            self.directory.name, "t.todotxt", "x 2026-12-01 uno\n"
        )

        action, output = quiet(tasks.mark_as_wip, 0, self.now)

        self.assertIs(action, False)
        self.assertIn("ya está marcada como hecha", output)


class TasksTitleTests(unittest.TestCase):
    def test_add_tasks_title_appends_a_markdown_heading(self):
        with tempfile.TemporaryDirectory() as directory:
            path, tasks, _ = make_tasks(directory, "t.todotxt", "uno\n")

            quiet(tasks.add_tasks_title, "Proyecto")

            self.assertEqual(path.read_text(encoding="utf-8"), "uno\n\n## Proyecto\n")
            self.assertEqual(len(tasks.tasks), 1)


if __name__ == "__main__":
    unittest.main()
