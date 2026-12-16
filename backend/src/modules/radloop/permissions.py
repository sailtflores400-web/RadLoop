from enum import StrEnum

from ...infrastructure.permissions import register_permissions


@register_permissions("rad")
class Rad(StrEnum):
    DOCTOR = "rad.doctor"
    NURSE = "rad.nurse"
    MANAGER = "rad.manager"
    ADMIN = "rad.admin"
    PATIENT = "rad.patient"
