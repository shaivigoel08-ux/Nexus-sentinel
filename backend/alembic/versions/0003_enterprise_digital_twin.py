"""phase 2a enterprise digital twin schema

Revision ID: d4e7a91c2b03
Revises: c8a12f4e9102
Create Date: 2026-12-26 16:20:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d4e7a91c2b03"
down_revision: Union[str, None] = "c8a12f4e9102"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "departments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("business_unit", sa.String(length=120), nullable=False),
        sa.Column("owner_name", sa.String(length=120), nullable=False),
        sa.Column("owner_email", sa.String(length=160), nullable=False),
        sa.Column("criticality_tier", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_departments_code"), "departments", ["code"], unique=True)
    op.create_index(op.f("ix_departments_id"), "departments", ["id"], unique=False)

    op.create_table(
        "network_zones",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("security_level", sa.Integer(), nullable=False),
        sa.Column("cidr_block", sa.String(length=32), nullable=False),
        sa.Column("isolation_policy", sa.String(length=64), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_network_zones_code"), "network_zones", ["code"], unique=True)
    op.create_index(op.f("ix_network_zones_id"), "network_zones", ["id"], unique=False)

    op.create_table(
        "network_subnets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("zone_id", sa.Integer(), nullable=False),
        sa.Column("cidr", sa.String(length=32), nullable=False),
        sa.Column("vlan_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("gateway_ip", sa.String(length=45), nullable=False),
        sa.Column("gateway_node_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["gateway_node_id"], ["network_nodes.id"], name="fk_subnet_gateway_node", ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["zone_id"], ["network_zones.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_network_subnets_cidr"), "network_subnets", ["cidr"], unique=True)
    op.create_index(op.f("ix_network_subnets_id"), "network_subnets", ["id"], unique=False)
    op.create_index(op.f("ix_network_subnets_zone_id"), "network_subnets", ["zone_id"], unique=False)

    op.create_table(
        "topology_snapshots",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("version", sa.String(length=32), nullable=False),
        sa.Column("seed", sa.Integer(), nullable=False),
        sa.Column("node_count", sa.Integer(), nullable=False),
        sa.Column("connection_count", sa.Integer(), nullable=False),
        sa.Column("parameters", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_topology_snapshots_id"), "topology_snapshots", ["id"], unique=False)

    op.add_column("network_nodes", sa.Column("asset_uid", sa.String(length=48), nullable=True))
    op.add_column("network_nodes", sa.Column("hostname", sa.String(length=128), nullable=True))
    op.add_column("network_nodes", sa.Column("mac_address", sa.String(length=17), nullable=True))
    op.add_column("network_nodes", sa.Column("os_name", sa.String(length=64), nullable=True))
    op.add_column("network_nodes", sa.Column("service_roles", sa.JSON(), server_default="[]", nullable=False))
    op.add_column("network_nodes", sa.Column("lifecycle_status", sa.String(length=24), server_default="active", nullable=False))
    op.add_column("network_nodes", sa.Column("owner", sa.String(length=120), nullable=True))
    op.add_column("network_nodes", sa.Column("department_id", sa.Integer(), nullable=True))
    op.add_column("network_nodes", sa.Column("zone_id", sa.Integer(), nullable=True))
    op.add_column("network_nodes", sa.Column("subnet_id", sa.Integer(), nullable=True))

    op.create_index(op.f("ix_network_nodes_asset_uid"), "network_nodes", ["asset_uid"], unique=True)
    op.create_index(op.f("ix_network_nodes_department_id"), "network_nodes", ["department_id"], unique=False)
    op.create_index(op.f("ix_network_nodes_zone_id"), "network_nodes", ["zone_id"], unique=False)
    op.create_index(op.f("ix_network_nodes_subnet_id"), "network_nodes", ["subnet_id"], unique=False)
    with op.batch_alter_table("network_nodes") as batch_op:
        batch_op.create_foreign_key("fk_node_department", "departments", ["department_id"], ["id"], ondelete="SET NULL")
        batch_op.create_foreign_key("fk_node_zone", "network_zones", ["zone_id"], ["id"], ondelete="SET NULL")
        batch_op.create_foreign_key("fk_node_subnet", "network_subnets", ["subnet_id"], ["id"], ondelete="SET NULL")

    op.add_column("network_connections", sa.Column("allowed_protocols", sa.JSON(), server_default="[]", nullable=False))
    op.add_column("network_connections", sa.Column("allowed_ports", sa.JSON(), server_default="[]", nullable=False))
    op.add_column("network_connections", sa.Column("direction", sa.String(length=24), server_default="bidirectional", nullable=False))
    op.add_column("network_connections", sa.Column("purpose", sa.String(length=64), server_default="service_traffic", nullable=False))
    op.add_column("network_connections", sa.Column("trust_level", sa.String(length=24), server_default="internal", nullable=False))


def downgrade() -> None:
    op.drop_column("network_connections", "trust_level")
    op.drop_column("network_connections", "purpose")
    op.drop_column("network_connections", "direction")
    op.drop_column("network_connections", "allowed_ports")
    op.drop_column("network_connections", "allowed_protocols")

    with op.batch_alter_table("network_nodes") as batch_op:
        batch_op.drop_constraint("fk_node_subnet", type_="foreignkey")
        batch_op.drop_constraint("fk_node_zone", type_="foreignkey")
        batch_op.drop_constraint("fk_node_department", type_="foreignkey")
    op.drop_index(op.f("ix_network_nodes_subnet_id"), table_name="network_nodes")
    op.drop_index(op.f("ix_network_nodes_zone_id"), table_name="network_nodes")
    op.drop_index(op.f("ix_network_nodes_department_id"), table_name="network_nodes")
    op.drop_index(op.f("ix_network_nodes_asset_uid"), table_name="network_nodes")
    op.drop_column("network_nodes", "subnet_id")
    op.drop_column("network_nodes", "zone_id")
    op.drop_column("network_nodes", "department_id")
    op.drop_column("network_nodes", "owner")
    op.drop_column("network_nodes", "lifecycle_status")
    op.drop_column("network_nodes", "service_roles")
    op.drop_column("network_nodes", "os_name")
    op.drop_column("network_nodes", "mac_address")
    op.drop_column("network_nodes", "hostname")
    op.drop_column("network_nodes", "asset_uid")

    op.drop_index(op.f("ix_topology_snapshots_id"), table_name="topology_snapshots")
    op.drop_table("topology_snapshots")

    op.drop_index(op.f("ix_network_subnets_zone_id"), table_name="network_subnets")
    op.drop_index(op.f("ix_network_subnets_id"), table_name="network_subnets")
    op.drop_index(op.f("ix_network_subnets_cidr"), table_name="network_subnets")
    op.drop_table("network_subnets")

    op.drop_index(op.f("ix_network_zones_id"), table_name="network_zones")
    op.drop_index(op.f("ix_network_zones_code"), table_name="network_zones")
    op.drop_table("network_zones")

    op.drop_index(op.f("ix_departments_id"), table_name="departments")
    op.drop_index(op.f("ix_departments_code"), table_name="departments")
    op.drop_table("departments")
