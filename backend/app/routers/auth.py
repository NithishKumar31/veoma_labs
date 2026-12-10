import re
import uuid
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import User
from ..schemas import Token, LoginRequest, CheckEmailRequest, RegisterRequest, UserResponse
from ..auth import (
    verify_password, get_password_hash, create_access_token,
    get_current_user, log_audit, ACCESS_TOKEN_EXPIRE_MINUTES
)

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _generate_unique_username(db: Session, email: str) -> str:
    local_part = email.split("@")[0].lower()
    base = re.sub(r"[^a-z0-9_]", "_", local_part).strip("_") or "user"
    base = base[:40]
    if base == "admin":
        base = f"user_{base}"
    candidate = base
    while db.query(User).filter(func.lower(User.username) == candidate.lower()).first():
        candidate = f"{base}_{uuid.uuid4().hex[:4]}"
    return candidate


@router.post("/check-email")
def check_email_status(req: CheckEmailRequest, db: Session = Depends(get_db)):
    clean_email = str(req.email).strip().lower()
    user = db.query(User).filter(func.lower(User.email) == clean_email).first()
    return {
        "email": clean_email,
        "registered": bool(user)
    }


@router.post("/register")
def register_account(req: RegisterRequest, db: Session = Depends(get_db)):
    clean_email = str(req.email).strip().lower()
    password = req.password or ""
    if len(password) < 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 6 characters long."
        )

    existing = db.query(User).filter(func.lower(User.email) == clean_email).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This email ID is already registered. Please sign in with your password."
        )

    clean_name = (req.full_name or "").strip()
    if not clean_name:
        clean_name = clean_email.split("@")[0].replace(".", " ").replace("_", " ").title() or "Workspace User"

    new_user = User(
        username=_generate_unique_username(db, clean_email),
        email=clean_email,
        full_name=clean_name,
        role="SUB_ADMIN",
        permissions={
            "can_view_profits": True,
            "can_view_salaries": True,
            "can_view_gst": True,
            "can_manage_users": False,
            "can_delete_financials": True,
            "can_manage_inventory": True,
            "can_manage_workshops": True,
            "can_backup_database": False,
        },
        password_hash=get_password_hash(password),
        is_active=True,
    )
    db.add(new_user)
    db.flush()

    log_audit(
        db=db,
        user=new_user,
        action="REGISTER",
        module="AUTH",
        record_id=new_user.id,
        remarks=f"New account registered for {clean_email}"
    )
    db.commit()
    db.refresh(new_user)

    return {
        "message": "Password created successfully. You can now sign in with your email ID and password.",
        "user": {
            "id": new_user.id,
            "username": new_user.username,
            "email": new_user.email,
            "full_name": new_user.full_name,
            "role": new_user.role,
            "permissions": new_user.permissions or {},
            "is_active": new_user.is_active,
        }
    }

@router.post("/login", response_model=Token)
def login(login_req: LoginRequest, db: Session = Depends(get_db)):
    email_input = (login_req.email or "").strip().lower()
    username_input = (login_req.username or "").strip().lower()

    user = None
    if email_input:
        user = db.query(User).filter(func.lower(User.email) == email_input).first()
    elif username_input:
        # Support email passed in username field for standard OAuth/clients
        user = db.query(User).filter(
            (func.lower(User.email) == username_input) | (func.lower(User.username) == username_input)
        ).first()

    if not user or not verify_password(login_req.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email ID or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated. Contact administrator."
        )

    access_token_expires = timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={"sub": user.username, "role": user.role, "id": user.id},
        expires_delta=access_token_expires
    )

    log_audit(
        db=db,
        user=user,
        action="LOGIN",
        module="AUTH",
        record_id=user.id,
        remarks=f"User {user.username} logged in successfully"
    )
    db.commit()

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
            "permissions": user.permissions or {}
        }
    }

@router.get("/me", response_model=UserResponse)
def get_current_user_profile(current_user: User = Depends(get_current_user)):
    return current_user

@router.post("/change-password")
def change_password(
    data: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    old_password = data.get("old_password")
    new_password = data.get("new_password")
    if not old_password or not new_password:
        raise HTTPException(status_code=400, detail="Both old and new passwords are required")

    if not verify_password(old_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    current_user.password_hash = get_password_hash(new_password)
    log_audit(
        db=db,
        user=current_user,
        action="UPDATE",
        module="AUTH",
        record_id=current_user.id,
        remarks="Password changed"
    )
    db.commit()
    return {"message": "Password changed successfully"}
