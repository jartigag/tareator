from datetime import date, datetime
from os import path

def bold(text): return f"\033[1m{text}\033[0m"
def red(text): return f"\033[1;31m{text}\033[0m"
def green(text): return f"\033[1;32m{text}\033[0m"

def todotxt_sort(lines, key=None):
    """Sort raw todo.txt lines case-insensitively, like the CLI's ``sort -f -k2``."""
    def sort_key(line):
        text = line if key is None else key(line)
        return text.rstrip('\r\n').casefold()

    return sorted(lines, key=sort_key)

basic_taskscommands = f"""
{bold('lo que acabo de hacer')}       añade "lo que acabo de hacer" al registro de acciones

{bold('*una tarea pendiente')}        añade "una tarea pendiente" a la lista de tareas
{bold('1')}                           marca la tarea pendiente 1 como hecha
{bold('.5')}                          marca la tarea 5 como en progreso (si había otra en progreso, esa vuelve a pendiente)"""

advanced_taskscommands = f"""
{bold('+proyecto')}                   etiqueta una tarea con un proyecto
{bold('@contexto')}                   etiqueta una tarea con un contexto"""

class Tasks:
    def __init__(self, tasks_file, marks):
        self.tasks_file = tasks_file
        self.markdown_mode = path.splitext(tasks_file)[1].lower() == '.md'
        self.marks = marks
        self.tasks = []
        self.task_line_indexes = []
        self.displayed_task_indexes = []
        self.subtasks_titles = []
        self.read_tasks_file()

    def read_tasks_file(self):
        self.tasks.clear()
        self.task_line_indexes = []
        self.displayed_task_indexes = []
        indexed_lines = []
        print()
        print(f"{bold('[[ TAREATOR: lista {} ]]')}\n".format(path.basename(self.tasks_file)))
        with open(self.tasks_file, encoding='utf-8-sig') as f:
            for line_index, line in enumerate(f.read().splitlines()):
                line = line.strip()
                if not line or line.startswith('#'):
                    continue
                if self.markdown_mode and not line.startswith('- ['):
                    continue

                if line == '[/]' or line.startswith('[/] '):
                    status = 'wip'
                    task = line[4:].strip()
                elif line.startswith('x '):
                    status = 'done'
                    task = line[2:].strip()
                    if len(task) >= 10:
                        try:
                            datetime.strptime(task[:10], '%Y-%m-%d')
                        except ValueError:
                            pass
                        else:
                            if task[10:11].isspace():
                                task = task[11:].strip()
                elif line.startswith('- [x]'):
                    status = 'done'
                    task = line[5:].strip()
                elif line.startswith('- [/]'):
                    status = 'wip'
                    task = line[5:].strip()
                elif line.startswith('- [ ]'):
                    status = 'to-do'
                    task = line[5:].strip()
                else:
                    status = 'to-do'
                    task = line

                self.tasks.append({'task': task, 'status': status, 'title': ''})
                task_index = len(self.tasks) - 1
                self.task_line_indexes.append(line_index)
                indexed_lines.append((task_index, line))

        self.displayed_task_indexes = [
            task_index
            for task_index, _ in todotxt_sort(indexed_lines, key=lambda item: item[1])
        ]
        for displayed_index, task_index in enumerate(self.displayed_task_indexes):
            task = self.tasks[task_index]
            print(f"{displayed_index}.{self.marks[task['status']]} {task['task']}")
        print()

    def write_tasks_file(self, new_task = {'task': '', 'status': '', 'title': ''}):
        with open(self.tasks_file, encoding='utf-8') as inf:
            lines = inf.readlines()

        for task_index, line_index in enumerate(self.task_line_indexes):
            if task_index >= len(self.tasks):
                break

            task = self.tasks[task_index]
            if self.markdown_mode:
                status_mark = {'done': 'x', 'wip': '/', 'to-do': ' '}[task['status']]
                original_line = lines[line_index]
                indentation = original_line[:len(original_line) - len(original_line.lstrip())]
                replacement = f"{indentation}- [{status_mark}] {task['task']}"
            else:
                if task['status'] == 'done':
                    replacement = f"x {date.today().isoformat()} {task['task']}"
                elif task['status'] == 'wip':
                    replacement = f"[/] {task['task']}"
                else:
                    replacement = task['task']
            lines[line_index] = replacement + '\n'

        if new_task['task']:
            if self.markdown_mode:
                if lines and not lines[-1].endswith('\n'):
                    lines[-1] += '\n'
                lines.append(f"- [ ] {new_task['task']}\n")
            else:
                lines.append(new_task['task'] + '\n')

        with open(self.tasks_file, 'w', encoding='utf-8', newline='') as outf:
            outf.writelines(lines)

    def add_task(self, task, subtask_title=''):
        new_task = {'task': task, 'status': "to-do", 'title': subtask_title }
        self.write_tasks_file(new_task)
        self.read_tasks_file()

    def mark_as_done(self, i, dtime):
        task = self.tasks[self.displayed_task_indexes[i]]
        if task['status'] != "done":
            task['status'] = "done"
            self.write_tasks_file()
            self.read_tasks_file()
            print(f"{green('[x]')} has marcado '{task['task'].strip()}' como hecha a las { dtime.time().isoformat() }")
            return f"[x] {task['task'].strip()}"
        else:
            print(f"{red('[!]')} '{task['task'].strip()}' ya está marcada como hecha")
            return False

    def mark_as_wip(self, i, dtime):
        task = self.tasks[self.displayed_task_indexes[i]]
        if task['status']=="to-do":
            for j,t in enumerate(self.tasks):
                if self.tasks[j]['status']=="wip":
                    self.tasks[j]['status'] = "to-do" # only one "wip" task at a time
            task['status'] = "wip"
            self.write_tasks_file()
            self.read_tasks_file()
            print(f"{green('[/]')} has marcado '{task['task'].strip()}' como en progreso a las { dtime.time().isoformat() }")
            return f"[/] {task['task'].strip()}"
        elif task['status']=="wip":
            print(f"[!] aunque '{task['task'].strip()}' ya estaba marcada como en progreso, se registrará esta acción con la hora actual")
            print(f"{green('[/]')} has marcado '{task['task'].strip()}' como en progreso a las { dtime.time().isoformat() }")
            return f"[/] {task['task'].strip()}"
        elif task['status']=="done":
            print(f"{red('[!]')} '{task['task'].strip()}' ya está marcada como hecha")
            return False

    def add_tasks_title(self, title):
        with open(self.tasks_file, 'a') as f:
            f.write(f"\n## {title}\n")
        self.read_tasks_file()
