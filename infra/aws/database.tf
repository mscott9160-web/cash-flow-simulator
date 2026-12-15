# Ephemeral values are never written to the plan or state.
ephemeral "random_password" "database" {
  length  = 32
  special = false # The password goes inside a URL.
}

ephemeral "random_password" "auth" {
  length  = 64
  special = false
}

resource "aws_db_subnet_group" "main" {
  name       = var.name
  subnet_ids = aws_subnet.private[*].id
}

# Holds synthetic data only and is deleted at teardown, so it keeps no final snapshot.
resource "aws_db_instance" "main" {
  identifier                 = var.name
  engine                     = "postgres"
  engine_version             = var.postgres_version
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  storage_type               = "gp3"
  storage_encrypted          = true
  db_name                    = "cashflow"
  username                   = "cashflow"
  password_wo                = ephemeral.random_password.database.result
  password_wo_version        = var.secrets_version
  db_subnet_group_name       = aws_db_subnet_group.main.name
  vpc_security_group_ids     = [aws_security_group.database.id]
  publicly_accessible        = false
  backup_retention_period    = 1
  auto_minor_version_upgrade = true
  apply_immediately          = true
  skip_final_snapshot        = true
}

resource "aws_ssm_parameter" "database_url" {
  name             = "/${var.name}/database-url"
  type             = "SecureString"
  value_wo         = "postgresql://cashflow:${ephemeral.random_password.database.result}@${aws_db_instance.main.endpoint}/cashflow?sslmode=require"
  value_wo_version = var.secrets_version
}

resource "aws_ssm_parameter" "auth_secret" {
  name             = "/${var.name}/auth-secret"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.auth.result
  value_wo_version = var.secrets_version
}
