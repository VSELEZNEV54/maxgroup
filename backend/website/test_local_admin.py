import os
from io import StringIO
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

ENV = {"LOCAL_ADMIN_USER": "owner", "LOCAL_ADMIN_PASSWORD": "initial-generated-password"}


class LocalAdminTests(TestCase):
    def run_command(self):
        with mock.patch.dict(os.environ, ENV):
            call_command("local_admin", stdout=StringIO())

    @override_settings(SITE_INDEXABLE=False)
    def test_closed_copy_gets_admin_from_environment(self):
        self.run_command()
        user = get_user_model().objects.get(username="owner")
        self.assertTrue(user.is_superuser)
        self.assertTrue(user.check_password(ENV["LOCAL_ADMIN_PASSWORD"]))

    @override_settings(SITE_INDEXABLE=False)
    def test_changed_password_survives_restart(self):
        get_user_model().objects.create_superuser("owner", "", "owner-chosen-password")
        self.run_command()
        self.assertTrue(get_user_model().objects.get(username="owner").check_password("owner-chosen-password"))

    @override_settings(SITE_INDEXABLE=True)
    def test_switch_to_production_keeps_admin_made_on_stage(self):
        get_user_model().objects.create_superuser("owner", "", "owner-chosen-password")
        self.run_command()
        self.assertTrue(get_user_model().objects.get(username="owner").check_password("owner-chosen-password"))

    @override_settings(SITE_INDEXABLE=True)
    def test_production_does_not_create_admin_from_environment(self):
        with self.assertRaises(CommandError):
            self.run_command()
        self.assertFalse(get_user_model().objects.filter(username="owner").exists())
