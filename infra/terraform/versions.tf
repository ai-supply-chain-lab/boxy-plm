terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.40"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = ">= 6.40"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6"
    }
  }

  # Recommended: keep the state in a private bucket, because it holds the
  # database password. Create the bucket once, then uncomment and fill in.
  # backend "gcs" {
  #   bucket = "YOUR_PRIVATE_STATE_BUCKET"
  #   prefix = "boxy-plm"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

provider "google-beta" {
  project = var.project_id
  region  = var.region
}
