#!/usr/bin/env python3
#
#usage: ./visualize_cal.py ~/.tareator/register.tareas-personal.csv

from http.server import HTTPServer, SimpleHTTPRequestHandler
import json, sys, os
from datetime import datetime

if __name__ == "__main__":

    try:

        for arg in sys.argv[1:]:

            tstamps = { int(datetime.fromisoformat(line.split(',')[0]).timestamp()): 1 for line in open(arg).readlines() }

            with open(f"cal-heatmap/data-{os.path.basename(arg)}.json", "w") as f:
                json.dump(tstamps, f, indent=2)

            os.system(f'sed -i "s/mydata.json/data-{os.path.basename(arg)}.json/g" cal-heatmap/index.html')

        os.chdir('cal-heatmap')

        LISTEN = ('localhost', 8000)
        httpd = HTTPServer(LISTEN, SimpleHTTPRequestHandler)
        print(f"Serving on http://{LISTEN[0]}:{LISTEN[1]}")
        httpd.serve_forever()

    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
