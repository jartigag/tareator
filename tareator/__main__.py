#!/usr/bin/env python3

"""Punto de entrada de la CLI de tareator (`python -m tareator [fichero] [-s] [register2echo]`).

Muestra la lista de tareas, lee lo que escribe la persona usuaria y lo interpreta:
marcar tareas, añadir tareas, registrar acciones o ejecutar comandos (`/commit`,
`/registro`...). Cada acción se anota en `register*.csv`.
"""

__version__ = "3.1"
__author__ = "@jartigag"
__url__ = "https://github.com/jartigag/tareator"

import sys
import csv
from os import system, path
from datetime import datetime

#class:
from .tasks import Tasks
#functions:
from .commands    import parse_commands, complete_commands
from .tasks import bold, red, green
#variables:
from .commands    import commands_list, timetracker_commands
from .tasks import basic_taskscommands, advanced_taskscommands

tasks_file = sys.argv[1] if len(sys.argv)>1 else 'readme.todotxt'
register_file = path.join( path.dirname(tasks_file), 'register{}.csv'.format( '' if len(sys.argv)==1 else '.'+path.splitext(path.basename(tasks_file))[0]) )

def init(silent_flag=False, publisher_function='register2shptime'):
    """Prepara los ficheros de trabajo y lee las opciones de la línea de comandos.

    Crea `tasks_file` y `register_file` si no existen y, salvo con `-s/--silent`,
    registra la apertura de la sesión (`--open tareator--`).

    Args:
        silent_flag: valor inicial de la opción silenciosa (también se activa con
            `-s`/`--silent` en `sys.argv`).
        publisher_function: publicador por defecto (`register2echo` si se indica en
            `sys.argv`).

    Returns:
        Tupla `(marks, silent_flag, publisher_function)`; `marks` asocia cada estado
        de tarea (`done`, `wip`, `to-do`) con su marca (`[x]`, `[/]`, `[ ]`).
    """
    open(tasks_file,'a+').close() # touch
    open(register_file,'a+').close() # touch

    if len(sys.argv)>2:
        if sys.argv[2] in ("-s","--silent"):
            silent_flag = True
        if sys.argv[2]=='register2echo':
            publisher_function = 'register2echo'
        if len(sys.argv)>3:
            if sys.argv[3] in ("-s","--silent"):
                silent_flag = True
            if sys.argv[3]=='register2echo':
                publisher_function = 'register2echo'

    now = datetime.now().replace(microsecond=0)
    if not silent_flag:
        write_register_file('--open tareator--', now)

    marks = {
        'done': '[x]',
        'wip': '[/]',
        'to-do': '[ ]'
    }

    return marks, silent_flag, publisher_function

def help_msg(publisher_function):
    """Imprime la ayuda corta: comandos básicos de tareas y de timetracker.

    Args:
        publisher_function: nombre del publicador que se muestra en `/commit`.
    """
    print(f"""la herramienta "tareator" responde interactivamente a lo que escribas. por ejemplo:
{basic_taskscommands}
{timetracker_commands(publisher_function)}

escribe 'hh' para mostrar la ayuda más detallada.
""")

def hhelp_msg(publisher_function):
    """Imprime la ayuda detallada (`hh`): funcionamiento, ficheros y todos los comandos.

    Args:
        publisher_function: nombre del publicador que se muestra en `/commit`.
    """
    print(f"""
tareator v{__version__}, de {__author__} ({__url__})
-----

escribí este script para solventar dos requerimientos comunes en una jornada laboral:
 - anotar las tareas pendientes
 - rellenar cómodamente el registro de horas con lo que he hecho

el funcionamiento de {bold('tareator')} se basa simplemente en dos ficheros de texto: una lista (readme.todotxt
por defecto, que también puede ser un README.md) y register.csv como histórico.

durante la jornada voy marcando tareas como en progreso o completadas, y apunto qué otras cosas he hecho.

cuando termino todo (o en cualquier momento de ese o de otro día), envío a la empresa el reporte de en qué
he estado trabajando. esto lo hago con el commando {bold('/commit')}, que vuelca lo que se ha escrito en register.csv
desde el último commit.

antes de enviar nada, se ajustan los intervalos de cada acción teniendo en cuenta los que hayas definido en
intervals.template (si no lo has hecho, la jornada por defecto va de 9.00 a 17.00), se redondean al cuarto
de hora y se abren en un editor de texto para poder modificarlos. cuando se cierra el editor, se ejecutan
las líneas de ese fichero.

en mi caso, uso por debajo una herramienta interna llamada {bold('shptime')} que publica en el timetracker de mi
empresa, pero puede sustituirse la función register2shptime() por el "publicador" que se quiera.

una funcionalidad muy interesante es etiquetar con {bold('alias de proyectos')} cada acción que se introduce.
si escribo "explicar cómo funciona #tareator", cuando haga /commit, el publicador (en este caso, shptime)
recibirá "tareator" como proyecto al que debe asignar esas horas.

las tareas usan el formato todo.txt: las pendientes van en texto plano, las completadas empiezan con
'x'y los proyectos y contextos se representan con los prefijos + y @.

== COMANDOS BÁSICOS DE TAREAS:{basic_taskscommands}

== COMANDOS DE TIMETRACKER:{timetracker_commands(publisher_function)}

== COMANDOS AVANZADOS DE TAREAS:{advanced_taskscommands}
""")

def write_register_file(action, dtime):
    """Añade una fila `fecha,acción` al final de `register_file`.

    Args:
        action: texto de la acción (por ejemplo `[x] tarea` o `--open tareator--`).
        dtime: momento en que se realizó; se guarda en formato ISO 8601.
    """
    with open(register_file,"a",newline='') as f: # if newline='' is not specified, newlines embedded inside quoted fields will not be interpreted correctly [..]
                                                  # https://docs.python.org/3/library/csv.html#id3
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow([dtime.isoformat(), action])

def confirm_action(action, dtime):
    """Pide confirmación para registrar `action` en el registro de acciones.

    Se acepta con `s`, `y` o Intro. Al confirmar recarga la lista de tareas (usa el
    objeto global `t`) e informa de la hora.

    Args:
        action: texto de la acción que se quiere registrar.
        dtime: momento en que se escribió la acción.

    Returns:
        `"[+] <acción>"` si se confirma; `False` si se descarta.
    """
    confirmation = input(f"registrar acción '{action}'? [S/n]").lower()
    if confirmation.startswith('s') or confirmation.startswith('y') or confirmation=="":
        t.read_tasks_file()
        print(f"{green('[+]')} has registrado '{action}' a las { dtime.time().isoformat() }")
        return f"[+] {action}"
    else:
        print(f"{red('[-]')} no añadido")
        return False

def parse_chars(opt, t):
    """Interpreta una entrada de texto libre (que no es un comando ni un número).

    - `*texto`: ofrece registrar `texto` como acción (pide confirmación).
    - `.N`: marca la tarea N como en progreso.
    - `#título`: añade un encabezado a la lista de tareas.
    - cualquier otro texto: se añade como tarea pendiente.

    Usa la variable global `now`, definida en el bucle principal.

    Args:
        opt: entrada de la persona usuaria (más de un carácter).
        t: objeto `Tasks` sobre el que se actúa.

    Returns:
        El texto que debe escribirse en el registro, o `False` si no hay nada que
        registrar.
    """
    action = False
    if opt[0]=="*":
        t.add_task( opt[1:].strip())
    elif opt[0]==".":
        if opt[1:].isdigit():
            if int(opt[1:])<len(t.tasks):
                action = t.mark_as_wip( int(opt[1:]), now )
            else:
                print(f"{red('[!]')} número inválido")
        else:
            print(f"{red('[!]')} número inválido")
    elif opt[0]=="#":
        t.add_tasks_title( opt[1:].strip() )
    else:
        action = confirm_action( opt, now )
    return action

if __name__ == '__main__':
    marks, silent_flag, publisher_function = init()
    t = Tasks(tasks_file, marks)
    while True:
        print(f"{bold('qué estás haciendo?')} ('h' para mostrar la ayuda, Intro para recargar)")
        try:
            action = False
            opt = complete_commands(commands_list)
            now = datetime.now().replace(microsecond=0)

            if opt=="h":
                t.read_tasks_file()
                print(f"{bold('qué estás haciendo?')} ('h' para mostrar la ayuda, Intro para recargar)")
                print(">> h")
                help_msg(publisher_function)
            elif opt=="hh":
                t.read_tasks_file()
                print(f"{bold('qué estás haciendo?')} ('h' para mostrar la ayuda, Intro para recargar)")
                print(">> hh")
                hhelp_msg(publisher_function)
            elif opt=="e":
                system(f"editor {tasks_file}")
            elif opt=="r":
                system(f"editor {register_file}")
            elif opt.isdigit():
                if int(opt)<len(t.tasks):
                    action = t.mark_as_done(int(opt), now)
                else:
                    print(f"{red('[!]')} número inválido")
            elif opt in commands_list:
                parse_commands(opt, now, t, register_file, publisher_function)
            elif len(opt)>1:
                action = parse_chars(opt, t)
            else:
                t.read_tasks_file()

            if action:
                write_register_file(action, now)

        except EOFError:
            now = datetime.now().replace(microsecond=0)
            if not silent_flag:
                write_register_file('--close tareator--', now)
            print()
            sys.exit()
        except KeyboardInterrupt:
            now = datetime.now().replace(microsecond=0)
            if not silent_flag:
                write_register_file('--close tareator--', now)
            print()
            sys.exit()
