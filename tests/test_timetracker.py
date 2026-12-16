import csv
import os
import tempfile
import unittest
from contextlib import contextmanager, redirect_stdout
from datetime import date, datetime, time, timedelta
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from tareator import timetracker
from tareator.timetracker import (
    alias_from_text,
    dump_commit,
    edit_commit,
    get_interval_hours,
    push_commit,
    register2echo,
    register2shptime,
    round_time,
)


@contextmanager
def working_directory():
    """Ejecuta el bloque dentro de un directorio temporal vacío."""
    previous = os.getcwd()
    with tempfile.TemporaryDirectory() as directory:
        os.chdir(directory)
        try:
            yield Path(directory)
        finally:
            os.chdir(previous)


class PublisherFunctionsTests(unittest.TestCase):
    def test_register2echo_uses_isoformat_for_other_days(self):
        start = datetime(2026, 12, 8, 9, 0)
        end = datetime(2026, 12, 8, 10, 0)

        self.assertEqual(
            register2echo("proyecto", "nota", start, end),
            'echo "nota from 2026-12-08T09:00:00 to 2026-12-08T10:00:00 #proyecto"',
        )

    def test_register2echo_uses_only_the_time_for_today(self):
        today = date.today()
        start = datetime.combine(today, time(9, 0))
        end = datetime.combine(today, time(10, 15))

        self.assertEqual(
            register2echo(False, "nota", start, end),
            'echo "nota from 09:00 to 10:15"',
        )

    def test_register2shptime_defaults_the_project_to_otros(self):
        today = date.today()
        start = datetime.combine(today, time(9, 0))
        end = datetime.combine(today, time(9, 30))

        self.assertEqual(
            register2shptime(False, "nota", start, end),
            'shptime add -n Otros -t "nota" -s 09:00 -e 09:30',
        )
        self.assertEqual(
            register2shptime("web", "nota", start, end),
            'shptime add -n web -t "nota" -s 09:00 -e 09:30',
        )


class PushCommitTests(unittest.TestCase):
    def test_runs_and_removes_the_commit_file(self):
        with patch.object(timetracker, "system") as system:
            push_commit()

        self.assertEqual(
            [call.args[0] for call in system.call_args_list],
            ["sh commit.tmp", "rm commit.tmp"],
        )

    def test_reports_errors(self):
        output = StringIO()
        with patch.object(timetracker, "system", side_effect=OSError), \
                redirect_stdout(output):
            push_commit()

        self.assertIn("[-] error", output.getvalue())


class AliasFromTextTests(unittest.TestCase):
    def test_returns_the_first_alias_without_punctuation(self):
        self.assertEqual(alias_from_text("hacer #mi-proyecto, luego #otro"), "mi-proyecto")
        self.assertEqual(alias_from_text("revisar #web."), "web")

    def test_returns_false_when_there_is_no_alias(self):
        self.assertIs(alias_from_text("sin alias"), False)


class IntervalHoursTests(unittest.TestCase):
    def test_default_interval_when_there_is_no_template(self):
        with working_directory():
            self.assertEqual(
                get_interval_hours(),
                [[time(9, 0), time(17, 0)]],
            )

    def test_reads_intervals_and_ignores_comments_and_blank_lines(self):
        with working_directory():
            Path("intervals.template").write_text(
                "# jornada\n\n09:00-13:30\n14:00-17:30\n", encoding="utf-8"
            )

            self.assertEqual(
                get_interval_hours(),
                [[time(9, 0), time(13, 30)], [time(14, 0), time(17, 30)]],
            )

    def test_malformed_template_falls_back_to_the_default(self):
        with working_directory():
            Path("intervals.template").write_text("no es una hora\n", encoding="utf-8")

            self.assertEqual(get_interval_hours(), [[time(9, 0), time(17, 0)]])


class RoundTimeTests(unittest.TestCase):
    def test_rounds_to_the_nearest_quarter_of_an_hour(self):
        cases = {
            (9, 0, 0): (9, 0),
            (9, 7, 29): (9, 0),
            (9, 7, 30): (9, 15),
            (9, 22, 0): (9, 15),
            (9, 53, 0): (10, 0),
        }
        for (hour, minute, second), expected in cases.items():
            with self.subTest(hour=hour, minute=minute, second=second):
                rounded = round_time(datetime(2026, 12, 8, hour, minute, second))
                self.assertEqual(rounded, datetime(2026, 12, 8, *expected))


class DumpCommitTests(unittest.TestCase):
    def dump(self, actions, template="09:00-13:30\n14:00-17:30\n"):
        with working_directory():
            Path("intervals.template").write_text(template, encoding="utf-8")
            dump_commit(actions, "register2echo")
            return Path("commit.tmp").read_text(encoding="utf-8").splitlines()

    def test_actions_fill_consecutive_blocks_in_chronological_order(self):
        # las acciones se pasan de la más reciente a la más antigua
        actions = [
            [datetime(2026, 12, 8, 11, 0), "segunda"],
            [datetime(2026, 12, 8, 10, 0), "primera"],
        ]

        self.assertEqual(
            self.dump(actions),
            [
                'echo "primera from 2026-12-08T09:00:00 to 2026-12-08T10:00:00"',
                'echo "segunda from 2026-12-08T10:00:00 to 2026-12-08T13:30:00"',
            ],
        )

    def test_each_day_is_dumped_separately(self):
        actions = [
            [datetime(2026, 12, 9, 10, 0), "martes"],
            [datetime(2026, 12, 8, 10, 0), "lunes"],
        ]

        lines = self.dump(actions, template="09:00-17:00\n")

        self.assertEqual(len(lines), 2)
        self.assertIn("lunes from 2026-12-08T09:00:00", lines[0])
        self.assertIn("martes from 2026-12-09T09:00:00", lines[1])

    def test_action_after_the_first_interval_moves_to_the_next_one(self):
        actions = [[datetime(2026, 12, 8, 15, 0), "tarde"]]

        lines = self.dump(actions)

        self.assertEqual(
            lines,
            ['echo "tarde from 2026-12-08T09:00:00 to 2026-12-08T13:30:00"'],
        )


class EditCommitTests(unittest.TestCase):
    def run_edit_commit(self, rows):
        with working_directory():
            Path("intervals.template").write_text("09:00-17:00\n", encoding="utf-8")
            register = Path("register.csv")
            with register.open("w", newline="", encoding="utf-8") as file:
                csv.writer(file, lineterminator="\n").writerows(rows)

            output = StringIO()
            with patch.object(timetracker, "system"), redirect_stdout(output):
                edit_commit(datetime(2026, 12, 8, 18, 0), str(register), "register2echo")

            with register.open(newline="", encoding="utf-8") as file:
                saved = list(csv.reader(file))
            return saved, output.getvalue(), Path("commit.tmp").exists()

    def test_nothing_to_commit_after_a_marker(self):
        saved, output, dumped = self.run_edit_commit(
            [
                ["2026-12-08T10:00:00", "[+] hecha"],
                ["2026-12-08T11:00:00", "--committed until here--"],
            ]
        )

        self.assertIn("nada para hacer commit", output)
        self.assertFalse(dumped)
        self.assertEqual(len(saved), 2)

    def test_only_actions_after_the_last_marker_are_committed(self):
        saved, _, dumped = self.run_edit_commit(
            [
                ["2026-12-08T09:30:00", "[+] antigua"],
                ["2026-12-08T10:00:00", "--committed until here--"],
                ["2026-12-08T10:30:00", "--open tareator--"],
                ["2026-12-08T10:45:00", '[+] nueva "con comillas"'],
            ]
        )

        self.assertTrue(dumped)
        self.assertEqual(saved[-1][1], "--committed until here--")
        self.assertEqual(saved[-1][0], "2026-12-08T18:00:00")


if __name__ == "__main__":
    unittest.main()
