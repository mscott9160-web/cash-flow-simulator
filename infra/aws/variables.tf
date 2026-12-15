variable "name" {
  description = "Prefix and Project tag for every resource."
  type        = string
  default     = "cashflow-demo"
}

variable "github_repository" {
  description = "Repository whose master branch may deploy."
  type        = string
  default     = "mscott9160-web/cash-flow-simulator"
}

variable "postgres_version" {
  description = "Same major version as staging."
  type        = string
  default     = "18"
}

variable "secrets_version" {
  description = "Increase by one to generate a new database password and sign-in secret."
  type        = number
  default     = 1
}

variable "budget_email" {
  description = "Receives AWS budget alerts. Set it in terraform.tfvars, which Git ignores."
  type        = string
}

variable "budget_usd" {
  description = "Monthly spend that triggers budget alerts. AWS does not stop spending at this amount."
  type        = number
  default     = 10
}
