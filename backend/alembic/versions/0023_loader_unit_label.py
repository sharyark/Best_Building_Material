"""Challans sold by the loader rickshaw read "loader", not "bucket", as their unit (load_unit stays "bucket")."""

from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("UPDATE deliveries SET unit = 'loader' WHERE load_unit = 'bucket'")
    op.execute("UPDATE delivery_items SET unit = 'loader' WHERE load_unit = 'bucket'")


def downgrade():
    op.execute("UPDATE deliveries SET unit = 'bucket' WHERE load_unit = 'bucket'")
    op.execute("UPDATE delivery_items SET unit = 'bucket' WHERE load_unit = 'bucket'")
