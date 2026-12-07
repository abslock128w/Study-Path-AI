"""HTTP routes, grouped by who may call them.

public.py   - anyone: health, model info, predict, simulate
auth.py     - login, logout, session/CSRF token
teacher.py  - logged-in teachers only: batch upload, history, stats
pages.py    - the HTML pages and static files of the frontend
"""
