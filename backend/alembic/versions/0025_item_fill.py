"""How a material added on top of a challan was filled into the trolley, and who is paid for it."""

import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("delivery_items", sa.Column("loading", sa.String(6), nullable=True))
    op.add_column("delivery_items", sa.Column("loader_vehicle_id", sa.BigInteger(), nullable=True))
    op.add_column("delivery_items", sa.Column("loader_driver_id", sa.BigInteger(), nullable=True))
    op.add_column("delivery_items", sa.Column("loader_trips", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("delivery_items", sa.Column("loader_pay", sa.Numeric(14, 2), nullable=False, server_default="0"))
    op.add_column("delivery_items", sa.Column("hand_fill_pay", sa.Numeric(14, 2), nullable=False, server_default="0"))
    op.create_foreign_key("fk_delivery_items_loader_vehicle", "delivery_items", "vehicles", ["loader_vehicle_id"], ["id"])
    op.create_foreign_key("fk_delivery_items_loader_driver", "delivery_items", "staff", ["loader_driver_id"], ["id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM delivery_items WHERE loading IS NOT NULL")):
        raise RuntimeError("Added materials record how they were filled. Downgrading would discard their fill pay.")
    op.drop_constraint("fk_delivery_items_loader_driver", "delivery_items", type_="foreignkey")
    op.drop_constraint("fk_delivery_items_loader_vehicle", "delivery_items", type_="foreignkey")
    for col in ("hand_fill_pay", "loader_pay", "loader_trips", "loader_driver_id", "loader_vehicle_id", "loading"):
        op.drop_column("delivery_items", col)
