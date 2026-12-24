"""
Promote the already-trained Dead-Stock v2 candidate (dead_stock_candidate_v2.joblib)
into src/ml/models/trainedModels.json WITHOUT retraining or modifying hyperparameters.

Preserves:
  - demand_model (11 features, random_forest_regressor) untouched
  - evaluation_report.json, evaluation_report_purged.json,
    evaluation_report_deadstock_optimised.json, experiment_deadstock_v2_report.json untouched
"""

from __future__ import annotations

import json
import joblib
import numpy as np

from train_models import (
    ARTIFACTS_DIR,
    FEATURE_NAMES as BASE_FEATURES,
    TS_MODEL_PATH,
    export_tree_dict,
)
from experiment_deadstock_features import ALL_FEATURES


def main() -> None:
    cand_path = ARTIFACTS_DIR / "dead_stock_candidate_v2.joblib"
    golden_path = ARTIFACTS_DIR / "dead_stock_candidate_v2_golden_vectors.json"
    v2_report_path = ARTIFACTS_DIR / "experiment_deadstock_v2_report.json"
    demand_joblib_path = ARTIFACTS_DIR / "demand_forecast_model.joblib"

    cand = joblib.load(cand_path)
    model = cand["model"]
    thr = float(cand["decision_threshold"])

    # Strict guardrails: verify we are promoting the exact approved candidate
    assert cand["config_id"] == "v2_19f_gbc_d3_n120_lr005_l30"
    assert type(model).__name__ == "GradientBoostingClassifier"
    assert model.n_estimators == 120
    assert model.learning_rate == 0.05
    assert model.max_depth == 3
    assert model.min_samples_leaf == 30
    assert model.subsample == 0.8
    assert thr == 0.33
    assert cand["features"] == ALL_FEATURES and len(ALL_FEATURES) == 19

    v2_report = json.loads(v2_report_path.read_text(encoding="utf-8"))
    golden_doc = json.loads(golden_path.read_text(encoding="utf-8"))
    existing_bundle = json.loads(TS_MODEL_PATH.read_text(encoding="utf-8"))
    demand_model = joblib.load(demand_joblib_path)

    # Enrich each of the 10 candidate golden vectors with demand_model's expected 11-feature output
    golden_vectors = []
    for vec in golden_doc["vectors"]:
        feats19 = vec["features"]
        assert len(feats19) == 19
        feats11 = np.array(feats19[:11], dtype=np.float64).reshape(1, -1)
        expected_demand = float(max(0.0, demand_model.predict(feats11)[0]))
        golden_vectors.append({
            "features": feats19,
            "expected_weekly_demand": round(expected_demand, 6),
            "expected_dead_stock_prob": vec["expected_dead_stock_prob"],
            "expected_dead_stock_pred": vec["expected_dead_stock_pred"],
        })

    raw_init = model._raw_predict_init(np.zeros((1, model.n_features_in_)))
    init_logit = float(raw_init.reshape(-1)[0])
    exported_clf = {
        "type": "gradient_boosting_classifier",
        "model_name": cand["config_id"],
        "learning_rate": float(model.learning_rate),
        "init_logit": round(init_logit, 6),
        "trees": [export_tree_dict(est[0]) for est in model.estimators_],
    }
    selected_v2 = v2_report["selected_v2_candidate"]

    # Keep demand_model intact on its original 11 features; promote dead_stock_model to 19 features
    existing_bundle["schema_version"] = 2
    existing_bundle["generated_at_utc"] = v2_report["generated_at_utc"]
    existing_bundle["split_methodology"] = "purged_chronological_4w_horizon_v2_19f"
    existing_bundle["features"] = BASE_FEATURES  # 11 features for demand_model
    existing_bundle["dead_stock_features"] = ALL_FEATURES  # 19 features for dead_stock_model
    existing_bundle["dead_stock_model"] = {
        **exported_clf,
        "features": ALL_FEATURES,
        "decision_threshold": thr,
        "test_metrics": selected_v2["test_at_median_threshold"],
        "validation_metrics": selected_v2["official_val_at_median_threshold"],
    }
    existing_bundle["golden_vectors"] = golden_vectors

    TS_MODEL_PATH.write_text(
        json.dumps(existing_bundle, separators=(",", ":")), encoding="utf-8"
    )
    print(
        f"Promoted {cand['config_id']} @ {thr:.2f} (19 features, 10 golden vectors) -> "
        f"{TS_MODEL_PATH} ({TS_MODEL_PATH.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
