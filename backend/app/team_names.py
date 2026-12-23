"""Shorter school names, for display only.

KenPom's names are the join key in `teamsMaster` and the ETL, so they stay as they are in both databases; the
API swaps in these when it sends a name to the site (Games: pregame.py, Models: models_api.py). Keyed by kpid.
Names over 15 characters have one, except Abilene Christian, Houston Christian and Northwestern St. (kept
in full on purpose), plus a few shorter ones (N. Iowa, N. Florida, USF).
"""

SHORT = {
    10: "App State", 15: "AR Pine Bluff", 27: "Boston U.", 37: "CSU Bakersfield",
    38: "CSU Fullerton", 43: "C. Arkansas", 44: "Central Conn.", 45: "C. Michigan", 46: "Charleston So.",
    53: "Coastal", 76: "ETSU", 77: "E. Illinois", 78: "E. Kentucky", 79: "E. Michigan",
    80: "E. Washington", 84: "FDU", 88: "FAU", 89: "FGCU", 96: "GW", 99: "Ga. Southern",
    119: "UIC", 127: "Purdue FW", 131: "Jax St.", 148: "UL Monroe", 152: "LMU",
    161: "UMES", 170: "Middle Tenn.", 174: "Miss. St.", 175: "MS Valley St.",
    183: "Mt. St. Mary's", 187: "Omaha", 198: "NC A&T", 199: "NC Central", 202: "N. Dakota St.", 203: "N. Florida",
    262: "S. Alabama", 267: "USF",
    206: "N. Arizona", 207: "N. Colorado", 208: "N. Illinois", 209: "N. Iowa", 210: "N. Kentucky",
    230: "Prairie View", 249: "Sam Houston", 264: "SC State", 266: "S. Dakota St.",
    268: "SE Missouri", 269: "SE Louisiana", 271: "S. Illinois", 273: "S. Utah", 279: "SF Austin",
    286: "UT Martin", 291: "Texas A&M-CC", 305: "UCSB", 318: "UTRGV", 338: "W. Carolina", 339: "W. Illinois",
    340: "W. Kentucky", 341: "W. Michigan", 356: "N. Alabama", 365: "S. Indiana", 374: "W. Florida",
}


def display_name(kpid, name):
    """The short name for a team, or `name` when it has none."""
    return SHORT.get(kpid, name)
