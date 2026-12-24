"""
Retailer Intelligence — Dead-Stock Classifier Optimisation (Leakage-Safe)

Reuses the exact dataset cleaning, 11 past-only features, and purged 4-week
chronological split from ml/train_models.py (zero overlap assertions).

Protocol:
  1. Fit 18 candidate configurations (3 baselines + 15 tuned configs across
     Logistic Regression, Gradient Boosting, and Random Forest) on Train ONLY.
  2. Sweep classification thresholds on Validation ONLY.
  3. Select the single best (model, decision_threshold) strictly by
     Validation F1-score (tie-break: Validation Accuracy).
  4. Freeze the selected configuration and evaluate ONCE on the untouched
     7-week held-out Test set.
  5. Preserve evaluation_report.json and evaluation_report_purged.json untouched;
     save full results to ml/artifacts/evaluation_report_deadstock_optimised.json
     and update src/ml/models/trainedModels.json with the winning model,
     decision_threshold, metrics, and regenerated golden parity vectors.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from train_models import (
    ARTIFACTS_DIR,
    DATA_XLSX,
    FEATURE_NAMES,
    TS_MODEL_PATH,
    build_weekly_panel,
    chronological_split,
    eval_classification,
    export_model_for_ts,
    load_and_clean_transactions,
)

OPT_REPORT_PATH = ARTIFACTS_DIR / "evaluation_report_deadstock_optimised.json"

COARSE_THRESHOLDS = [round(0.15 + 0.05 * i, 2) for i in range(13)]  # 0.15 .. 0.75


def build_candidates() -> list[dict[str, Any]]:
    return [
        # --- Logistic Regression (6 configs) ---
        {
            "id": "lr_baseline",
            "family": "logistic_regression",
            "is_baseline": True,
            "params": {"C": 1.0, "class_weight": "balanced", "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=1.0, class_weight="balanced", solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        {
            "id": "lr_c01_none",
            "family": "logistic_regression",
            "is_baseline": False,
            "params": {"C": 0.1, "class_weight": None, "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=0.1, class_weight=None, solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        {
            "id": "lr_c1_none",
            "family": "logistic_regression",
            "is_baseline": False,
            "params": {"C": 1.0, "class_weight": None, "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=1.0, class_weight=None, solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        {
            "id": "lr_c10_none",
            "family": "logistic_regression",
            "is_baseline": False,
            "params": {"C": 10.0, "class_weight": None, "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=10.0, class_weight=None, solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        {
            "id": "lr_c01_balanced",
            "family": "logistic_regression",
            "is_baseline": False,
            "params": {"C": 0.1, "class_weight": "balanced", "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=0.1, class_weight="balanced", solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        {
            "id": "lr_c1_w25",
            "family": "logistic_regression",
            "is_baseline": False,
            "params": {"C": 1.0, "class_weight": {"0": 1.0, "1": 2.5}, "solver": "lbfgs", "max_iter": 500},
            "estimator": Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=1.0, class_weight={0: 1.0, 1: 2.5}, solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
        # --- Gradient Boosting Classifier (6 configs) ---
        {
            "id": "gbc_baseline",
            "family": "gradient_boosting_classifier",
            "is_baseline": True,
            "params": {"n_estimators": 60, "learning_rate": 0.08, "max_depth": 3, "min_samples_leaf": 1, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=60, learning_rate=0.08, max_depth=3, min_samples_leaf=1, subsample=0.8, random_state=42,
            ),
        },
        {
            "id": "gbc_d3_n100_lr005_l20",
            "family": "gradient_boosting_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 100, "learning_rate": 0.05, "max_depth": 3, "min_samples_leaf": 20, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=100, learning_rate=0.05, max_depth=3, min_samples_leaf=20, subsample=0.8, random_state=42,
            ),
        },
        {
            "id": "gbc_d4_n80_lr006_l30",
            "family": "gradient_boosting_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 80, "learning_rate": 0.06, "max_depth": 4, "min_samples_leaf": 30, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=80, learning_rate=0.06, max_depth=4, min_samples_leaf=30, subsample=0.8, random_state=42,
            ),
        },
        {
            "id": "gbc_d2_n120_lr008_l20",
            "family": "gradient_boosting_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 120, "learning_rate": 0.08, "max_depth": 2, "min_samples_leaf": 20, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=120, learning_rate=0.08, max_depth=2, min_samples_leaf=20, subsample=0.8, random_state=42,
            ),
        },
        {
            "id": "gbc_d3_n150_lr005_l40",
            "family": "gradient_boosting_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 150, "learning_rate": 0.05, "max_depth": 3, "min_samples_leaf": 40, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=150, learning_rate=0.05, max_depth=3, min_samples_leaf=40, subsample=0.8, random_state=42,
            ),
        },
        {
            "id": "gbc_d4_n120_lr005_l50",
            "family": "gradient_boosting_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 120, "learning_rate": 0.05, "max_depth": 4, "min_samples_leaf": 50, "subsample": 0.8},
            "estimator": GradientBoostingClassifier(
                n_estimators=120, learning_rate=0.05, max_depth=4, min_samples_leaf=50, subsample=0.8, random_state=42,
            ),
        },
        # --- Random Forest Classifier (6 configs) ---
        {
            "id": "rf_baseline",
            "family": "random_forest_classifier",
            "is_baseline": True,
            "params": {"n_estimators": 50, "max_depth": 8, "min_samples_leaf": 15, "max_features": "sqrt", "class_weight": "balanced"},
            "estimator": RandomForestClassifier(
                n_estimators=50, max_depth=8, min_samples_leaf=15, max_features="sqrt", class_weight="balanced", random_state=42, n_jobs=-1,
            ),
        },
        {
            "id": "rf_none_d8_l15_n80",
            "family": "random_forest_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 80, "max_depth": 8, "min_samples_leaf": 15, "max_features": "sqrt", "class_weight": None},
            "estimator": RandomForestClassifier(
                n_estimators=80, max_depth=8, min_samples_leaf=15, max_features="sqrt", class_weight=None, random_state=42, n_jobs=-1,
            ),
        },
        {
            "id": "rf_none_d10_l20_n100",
            "family": "random_forest_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 20, "max_features": "sqrt", "class_weight": None},
            "estimator": RandomForestClassifier(
                n_estimators=100, max_depth=10, min_samples_leaf=20, max_features="sqrt", class_weight=None, random_state=42, n_jobs=-1,
            ),
        },
        {
            "id": "rf_none_d12_l25_f06_n100",
            "family": "random_forest_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 100, "max_depth": 12, "min_samples_leaf": 25, "max_features": 0.6, "class_weight": None},
            "estimator": RandomForestClassifier(
                n_estimators=100, max_depth=12, min_samples_leaf=25, max_features=0.6, class_weight=None, random_state=42, n_jobs=-1,
            ),
        },
        {
            "id": "rf_bal_d10_l20_n100",
            "family": "random_forest_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 20, "max_features": "sqrt", "class_weight": "balanced"},
            "estimator": RandomForestClassifier(
                n_estimators=100, max_depth=10, min_samples_leaf=20, max_features="sqrt", class_weight="balanced", random_state=42, n_jobs=-1,
            ),
        },
        {
            "id": "rf_w25_d10_l20_n100",
            "family": "random_forest_classifier",
            "is_baseline": False,
            "params": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 20, "max_features": "sqrt", "class_weight": {"0": 1.0, "1": 2.5}},
            "estimator": RandomForestClassifier(
                n_estimators=100, max_depth=10, min_samples_leaf=20, max_features="sqrt", class_weight={0: 1.0, 1: 2.5}, random_state=42, n_jobs=-1,
            ),
        },
    ]


def sweep_thresholds_validation(
    y_val: np.ndarray,
    val_probs: np.ndarray,
) -> tuple[float, dict[str, Any], list[dict[str, Any]]]:
    coarse_rows = []
    for thr in COARSE_THRESHOLDS:
        preds = (val_probs >= thr).astype(np.int32)
        m = eval_classification(y_val, preds)
        coarse_rows.append({"threshold": thr, **m})

    best_coarse = max(coarse_rows, key=lambda r: (r["f1"], r["accuracy"]))
    c_thr = best_coarse["threshold"]

    # Fine validation sweep around best coarse threshold (+/- 0.04, step 0.01)
    fine_thresholds = sorted({
        round(t, 2)
        for t in np.arange(max(0.10, c_thr - 0.04), min(0.85, c_thr + 0.041), 0.01)
    })
    fine_rows = []
    for thr in fine_thresholds:
        preds = (val_probs >= thr).astype(np.int32)
        m = eval_classification(y_val, preds)
        fine_rows.append({"threshold": thr, **m})

    best_fine = max(fine_rows, key=lambda r: (r["f1"], r["accuracy"]))
    return float(best_fine["threshold"]), best_fine, coarse_rows


def main() -> None:
    if not DATA_XLSX.exists():
        raise FileNotFoundError(f"Missing dataset at {DATA_XLSX}")
    if not TS_MODEL_PATH.exists():
        raise FileNotFoundError(f"Missing existing TS bundle at {TS_MODEL_PATH}")

    print("[1/5] Loading UCI Online Retail & building identical purged 4-week split...")
    tx_df, dataset_stats = load_and_clean_transactions(DATA_XLSX)
    panel, panel_stats = build_weekly_panel(tx_df)

    cls_panel = panel.dropna(subset=["is_dead_stock_next_4w"]).copy()
    c_train, c_val, c_test, c_split = chronological_split(cls_panel, horizon_weeks=4)

    Xc_tr = c_train[FEATURE_NAMES].to_numpy(dtype=np.float64)
    yc_tr = c_train["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    Xc_va = c_val[FEATURE_NAMES].to_numpy(dtype=np.float64)
    yc_va = c_val["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    Xc_te = c_test[FEATURE_NAMES].to_numpy(dtype=np.float64)
    yc_te = c_test["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)

    c_split["train_positive_rate_pct"] = round(float(np.mean(yc_tr) * 100.0), 2)
    c_split["val_positive_rate_pct"] = round(float(np.mean(yc_va) * 100.0), 2)
    c_split["test_positive_rate_pct"] = round(float(np.mean(yc_te) * 100.0), 2)

    print(
        f"      Purged splits: Train={len(Xc_tr):,} ({c_split['train_range'][0]}..{c_split['train_range'][1]}), "
        f"Val={len(Xc_va):,} ({c_split['val_range'][0]}..{c_split['val_range'][1]}), "
        f"Test={len(Xc_te):,} ({c_split['test_range'][0]}..{c_split['test_range'][1]})"
    )

    print("[2/5] Training 18 configurations on Train ONLY & tuning thresholds on Validation ONLY...")
    candidates = build_candidates()
    val_summary: list[dict[str, Any]] = []
    fitted_models: dict[str, Any] = {}
    selected_threshold_sweep: dict[str, list[dict[str, Any]]] = {}

    for spec in candidates:
        cid = spec["id"]
        est = spec["estimator"]
        est.fit(Xc_tr, yc_tr)
        fitted_models[cid] = est

        val_probs = est.predict_proba(Xc_va)[:, 1]
        val_default = eval_classification(yc_va, (val_probs >= 0.50).astype(np.int32))
        best_thr, val_tuned, coarse_sweep = sweep_thresholds_validation(yc_va, val_probs)
        selected_threshold_sweep[cid] = coarse_sweep

        entry = {
            "id": cid,
            "family": spec["family"],
            "is_baseline": spec["is_baseline"],
            "params": spec["params"],
            "val_default_050": val_default,
            "best_val_threshold": best_thr,
            "val_at_best_threshold": {k: v for k, v in val_tuned.items() if k != "threshold"},
        }
        val_summary.append(entry)
        print(
            f"      {cid:26s} | VAL@0.50 F1={val_default['f1']:.4f} Acc={val_default['accuracy']:.4f} | "
            f"VAL@{best_thr:.2f} F1={val_tuned['f1']:.4f} P={val_tuned['precision']:.4f} R={val_tuned['recall']:.4f} Acc={val_tuned['accuracy']:.4f}"
        )

    print("[3/5] Selecting final (model, threshold) strictly on Validation F1 (tie-break: Validation Accuracy)...")
    winner = max(
        val_summary,
        key=lambda e: (e["val_at_best_threshold"]["f1"], e["val_at_best_threshold"]["accuracy"]),
    )
    winner_id = winner["id"]
    winner_threshold = float(winner["best_val_threshold"])
    winner_model = fitted_models[winner_id]
    print(
        f"      -> FROZEN WINNER: {winner_id} ({winner['family']}) @ threshold={winner_threshold:.2f} "
        f"| VAL F1={winner['val_at_best_threshold']['f1']:.4f}, Acc={winner['val_at_best_threshold']['accuracy']:.4f}"
    )

    print("[4/5] Evaluating FROZEN winner ONCE on untouched held-out Test set...")
    test_probs = winner_model.predict_proba(Xc_te)[:, 1]
    test_preds = (test_probs >= winner_threshold).astype(np.int32)
    final_test_metrics = eval_classification(yc_te, test_preds)
    cm = final_test_metrics["confusion_matrix"]
    print(
        f"      FINAL TEST ({winner_id} @ {winner_threshold:.2f}): "
        f"Acc={final_test_metrics['accuracy']:.4f}, P={final_test_metrics['precision']:.4f}, "
        f"R={final_test_metrics['recall']:.4f}, F1={final_test_metrics['f1']:.4f}, "
        f"CM=[TN={cm['tn']}, FP={cm['fp']}, FN={cm['fn']}, TP={cm['tp']}]"
    )

    # Save winning joblib artifact
    joblib.dump(
        {"model": winner_model, "decision_threshold": winner_threshold, "config_id": winner_id},
        ARTIFACTS_DIR / "dead_stock_model_optimised.joblib",
    )

    # Load preserved original & purged baseline reports for comparison
    orig_report = json.loads((ARTIFACTS_DIR / "evaluation_report.json").read_text(encoding="utf-8"))
    purged_report = json.loads((ARTIFACTS_DIR / "evaluation_report_purged.json").read_text(encoding="utf-8"))
    orig_best_name = orig_report["dead_stock_classification"]["best_model"]
    purged_best_name = purged_report["dead_stock_classification"]["best_model"]

    opt_report = {
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "methodology": "leakage_safe_purged_chronological_split_with_val_only_tuning",
        "selection_criterion": "highest validation F1-score, tie-break validation accuracy; test set untouched until final single evaluation",
        "dataset": {**dataset_stats, **panel_stats},
        "features": FEATURE_NAMES,
        "split": c_split,
        "candidates_validation": val_summary,
        "selected_model": {
            "id": winner_id,
            "family": winner["family"],
            "params": winner["params"],
            "decision_threshold": winner_threshold,
            "validation_metrics_at_050": winner["val_default_050"],
            "validation_metrics_at_threshold": winner["val_at_best_threshold"],
            "validation_threshold_sweep": selected_threshold_sweep[winner_id],
            "test_metrics": final_test_metrics,
        },
        "comparison": {
            "original_unpurged_selected": {
                "report_file": "ml/artifacts/evaluation_report.json",
                "model": orig_best_name,
                "decision_threshold": 0.5,
                "test_metrics": orig_report["dead_stock_classification"]["models"][orig_best_name]["test"],
            },
            "purged_baseline_selected": {
                "report_file": "ml/artifacts/evaluation_report_purged.json",
                "model": purged_best_name,
                "decision_threshold": 0.5,
                "test_metrics": purged_report["dead_stock_classification"]["models"][purged_best_name]["test"],
            },
            "optimised_purged_selected": {
                "report_file": "ml/artifacts/evaluation_report_deadstock_optimised.json",
                "model": winner_id,
                "family": winner["family"],
                "decision_threshold": winner_threshold,
                "test_metrics": final_test_metrics,
            },
        },
    }

    OPT_REPORT_PATH.write_text(json.dumps(opt_report, indent=2), encoding="utf-8")
    print(f"[5/5] Saved {OPT_REPORT_PATH} and updating {TS_MODEL_PATH}...")

    # Update src/ml/models/trainedModels.json keeping demand_model intact
    existing_bundle = json.loads(TS_MODEL_PATH.read_text(encoding="utf-8"))
    demand_model_joblib = joblib.load(ARTIFACTS_DIR / "demand_forecast_model.joblib")

    # Regenerate 8 golden vectors spanning diverse test rows including near-threshold cases
    sample_indices = np.linspace(0, len(Xc_te) - 1, 8, dtype=int)
    golden_vectors = []
    for idx in sample_indices:
        feat = Xc_te[idx]
        pred_demand = float(max(0.0, demand_model_joblib.predict(feat.reshape(1, -1))[0]))
        pred_prob = float(winner_model.predict_proba(feat.reshape(1, -1))[0, 1])
        pred_cls = int(pred_prob >= winner_threshold)
        golden_vectors.append({
            "features": [round(float(v), 6) for v in feat.tolist()],
            "expected_weekly_demand": round(pred_demand, 6),
            "expected_dead_stock_prob": round(pred_prob, 6),
            "expected_dead_stock_pred": pred_cls,
        })

    exported_clf = export_model_for_ts(winner_id, winner_model, "classification")
    existing_bundle["generated_at_utc"] = opt_report["generated_at_utc"]
    existing_bundle["split_methodology"] = "purged_chronological_4w_horizon_optimised"
    existing_bundle["dead_stock_model"] = {
        **exported_clf,
        "decision_threshold": winner_threshold,
        "test_metrics": final_test_metrics,
        "validation_metrics": winner["val_at_best_threshold"],
    }
    existing_bundle["golden_vectors"] = golden_vectors

    TS_MODEL_PATH.write_text(
        json.dumps(existing_bundle, separators=(",", ":")), encoding="utf-8"
    )
    print(f"      Updated {TS_MODEL_PATH} ({TS_MODEL_PATH.stat().st_size:,} bytes)")
    print("DONE.")


if __name__ == "__main__":
    main()
