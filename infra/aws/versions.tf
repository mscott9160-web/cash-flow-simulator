terraform {
  # 1.11 added write-only arguments, which keep the database password out of the state file.
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}

provider "aws" {
  region = "us-east-1"

  default_tags {
    tags = { Project = var.name }
  }
}

data "aws_caller_identity" "current" {}
