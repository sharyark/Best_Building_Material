"""Bags and pieces: how many one trip carries, so a challan counts the driver's trips for them too."""

import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("materials", sa.Column("per_trip", sa.Numeric(12, 3), nullable=True))


def downgrade():
    op.drop_column("materials", "per_trip")
