"""Command-line account management and demo data.

    .venv/bin/python backend/manage.py list-users
    .venv/bin/python backend/manage.py create-user alice [--role teacher|admin|mentor] [--name "Alice Rao"]
    .venv/bin/python backend/manage.py set-password alice
    echo 'a-long-password' | .venv/bin/python backend/manage.py set-password alice --password-stdin
    .venv/bin/python backend/manage.py seed-demo [--reset]

The database is DATABASE_URL when set (PostgreSQL), otherwise the SQLite file.

Passwords are read with getpass (not echoed) or from stdin, never from the
command line, because command-line arguments end up in shell history and in
the process list.
"""

from pathlib import Path
import argparse
import getpass
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend import auth  # noqa: E402  (also puts src/ on sys.path)
import database  # noqa: E402
from backend.config import build_config, load_env_file, load_or_create_secret_key  # noqa: E402


def read_password(args, min_length):
    if args.password_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        password = getpass.getpass("New password: ")
        if getpass.getpass("Repeat password: ") != password:
            raise SystemExit("Passwords do not match.")
    try:
        auth.validate_new_password(password, min_length)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    return password


def database_of(config):
    """The configured database: DATABASE_URL if set, else the SQLite file."""
    return config.get("DATABASE_URL") or config["DATABASE_PATH"]


def command_list_users(config, args):
    users = database.list_users(database_of(config))
    if not users:
        print("No users.")
    for user in users:
        print(f"{user['id']:>4}  {user['username']:<24} {user['role']:<8} created {user['created_at']}")


def command_create_user(config, args):
    try:
        # Staff rules: plain lower-case ASCII, never shaped like a USN.
        username = auth.validate_staff_username(args.username)
    except ValueError as error:
        raise SystemExit(f"Username: {error}") from None
    display_name = None
    if args.name is not None:
        try:
            display_name = auth.clean_display_name(args.name)
        except ValueError as error:
            raise SystemExit(str(error)) from None
    if database.get_user_by_username(database_of(config), username):
        raise SystemExit(f"User {username!r} already exists.")
    password = read_password(args, config["MIN_PASSWORD_LENGTH"])
    database.create_user(database_of(config), username, auth.hash_password(password), args.role, display_name)
    print(f"Created {args.role} {username!r}.")


def command_set_password(config, args):
    username = auth.normalise_username(args.username)
    user = database.get_user_by_username(database_of(config), username)
    if not user:
        raise SystemExit(f"User {username!r} does not exist.")
    password = read_password(args, config["MIN_PASSWORD_LENGTH"])
    # update_password also logs the user out everywhere.
    database.update_password(database_of(config), user["id"], auth.hash_password(password))
    secret_key = config["SECRET_KEY"] or load_or_create_secret_key(config["INSTANCE_DIR"])
    # Clears the lockout counters of this username for every client address.
    database.clear_login_throttle(database_of(config), auth.username_key(user["username"], secret_key))
    print(f"Password updated for {user['username']!r}; existing logins were ended and any lockout cleared.")

    credentials_path = Path(config["INSTANCE_DIR"]) / "initial_credentials.txt"
    if credentials_username(credentials_path) == user["username"].lower():
        credentials_path.unlink()
        print(f"Deleted {credentials_path}: the password it contained is no longer valid.")


def command_seed_demo(config, args):
    from backend import demo

    demo.seed_demo(config, database_of(config), reset=args.reset)


def credentials_username(path):
    """The (lower-case) username named in initial_credentials.txt, or None.

    Only the "username:" line is read; the file's password is never printed.
    """
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in lines:
        if line.startswith("username:"):
            return line[len("username:"):].strip().lower()
    return None


def build_parser():
    parser = argparse.ArgumentParser(description="Manage StudyPath AI teacher accounts.")
    commands = parser.add_subparsers(dest="command", required=True)

    commands.add_parser("list-users", help="List all accounts.").set_defaults(handler=command_list_users)

    create = commands.add_parser("create-user", help="Create an account.")
    create.add_argument("username")
    create.add_argument("--role", choices=auth.CREATABLE_ROLES, default="teacher")
    create.add_argument("--name", help="Display name, e.g. \"Prof. Meera N\".")
    create.add_argument("--password-stdin", action="store_true", help="Read the password from stdin.")
    create.set_defaults(handler=command_create_user)

    reset = commands.add_parser("set-password", help="Change an account's password.")
    reset.add_argument("username")
    reset.add_argument("--password-stdin", action="store_true", help="Read the password from stdin.")
    reset.set_defaults(handler=command_set_password)

    demo = commands.add_parser("seed-demo", help="Create the demo classroom (CSE 6A).")
    demo.add_argument("--reset", action="store_true", help="Remove the previous demo data first.")
    demo.set_defaults(handler=command_seed_demo)
    return parser


def main(argv=None):
    load_env_file()
    args = build_parser().parse_args(argv)
    config = build_config()
    database.init_db(database_of(config))
    args.handler(config, args)


if __name__ == "__main__":
    main()
