from django.urls import path

from planner import views

urlpatterns = [
    path("api/plan", views.PlanView.as_view()),
    path("api/heatmap", views.HeatmapView.as_view()),
]
