"""Urdu name of a material, printed on challans and bills."""

import sqlalchemy as sa
from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("materials", sa.Column("name_ur", sa.String(100), nullable=True))


def downgrade():
    op.drop_column("materials", "name_ur")
