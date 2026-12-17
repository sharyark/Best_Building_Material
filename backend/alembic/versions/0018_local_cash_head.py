"""Local cash: what money paid out on a customer's behalf was for (its head, the "mad")."""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("payments", sa.Column("head", sa.String(60), nullable=True))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM payments WHERE purpose = 'local'")):
        raise RuntimeError("Local cash entries exist. Downgrading would lose what they were for.")
    op.drop_column("payments", "head")
