from datetime import datetime

from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .http import ProviderError
from .planning import MAX_HEATMAP_CELLS, TripError, heatmap, plan_trip


class PlaceSerializer(serializers.Serializer):
    # The US, Canada and Mexico: the rules and the time handling assume North America.
    lat = serializers.FloatField(min_value=14, max_value=72)
    lon = serializers.FloatField(min_value=-170, max_value=-52)

    def validate(self, data):
        return round(data["lat"], 5), round(data["lon"], 5)


class PlanSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.RegexField(r"^\d{4}-\d\d-\d\dT\d\d:\d\d$")
    load_lb = serializers.FloatField(min_value=0, max_value=80_000)
    interval = serializers.ChoiceField(choices=(10, 25, 50))

    def validate_departure(self, value):
        try:
            return datetime.fromisoformat(value)
        except ValueError as error:
            raise serializers.ValidationError("Enter a real date and time.") from error

    def validate(self, data):
        if data["origin"] == data["destination"]:
            raise serializers.ValidationError("Origin and destination are the same place.")
        return data


class HeatmapSerializer(serializers.Serializer):
    cells = serializers.ListField(
        child=PlaceSerializer(), min_length=1, max_length=MAX_HEATMAP_CELLS
    )
    start = serializers.DateTimeField()
    load_lb = serializers.FloatField(min_value=0, max_value=80_000)


class ServiceView(APIView):
    """Turns the two expected failures into a message the page can show."""

    def handle_exception(self, exc):
        if isinstance(exc, TripError):
            return Response({"detail": str(exc)}, status=400)
        if isinstance(exc, ProviderError):
            return Response({"detail": str(exc)}, status=502)
        return super().handle_exception(exc)


class PlanView(ServiceView):
    def post(self, request):
        form = PlanSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        return Response(plan_trip(**form.validated_data))


class HeatmapView(ServiceView):
    def post(self, request):
        form = HeatmapSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        return Response(heatmap(**form.validated_data))
