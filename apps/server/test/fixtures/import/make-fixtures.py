#!/usr/bin/env python3
"""Writes the spreadsheet files the import tests read.

The tests must read files as other programs write them, not files written by the code under test. So these are made
with openpyxl, xlsxwriter and LibreOffice, then committed. Run this script again only to change them:

    python3 apps/server/test/fixtures/import/make-fixtures.py

Every person, number and phone here is invented.
"""
import csv
import datetime as dt
import os
import shutil
import subprocess
import tempfile

import openpyxl
import xlsxwriter

HERE = os.path.dirname(os.path.abspath(__file__))


def out(name):
    return os.path.join(HERE, name)


def clients_agence():
    """A customer list as an agency keeps it in Excel: a title, an empty line, French headers, families one after the other."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Clients"
    ws.append(["Agence Atlas Voyages - Liste des clients 2026"])
    ws.append([])
    ws.append(["N°", "Civilité", "Nom", "Prénom", "Nom (arabe)", "Prénom (arabe)", "Date de naissance", "Lieu de naissance", "CIN", "Téléphone",
               "N° passeport", "Expiration passeport", "Ville", "Famille", "Lien de parenté", "Remarques"])
    rows = [
        [1, "M.", "BENALI", "Ahmed", "بنعلي", "أحمد", dt.date(1965, 3, 12), "Fès", "BE100101", "0600000101", "AB1000101", dt.date(2030, 5, 20), "Fès", "F1", "", ""],
        [2, "Mme", "EL IDRISSI", "Fatima Zahra", "الإدريسي", "فاطمة الزهراء", dt.date(1970, 7, 1), "Meknès", "BE100102", "06 00 00 01 02", "AB1000102", dt.date(2029, 11, 2), "Fès", "F1", "Épouse", ""],
        [3, "", "BENALI", "Youssef", "بنعلي", "يوسف", dt.date(2012, 9, 15), "Fès", "", "", "AB1000103", dt.date(2028, 1, 9), "Fès", "F1", "Fils", ""],
        [4, "", "BENALI", "Salma", "بنعلي", "سلمى", "28/02/2016", "Fès", "", "", "", "", "Fès", "F1", "Fille", "Sexe à compléter"],
        [],
        [5, "M.", "AIT OUAHMANE", "Lahcen", "أيت واحمان", "لحسن", "1958", "Tiznit", "JB100105", 600000105, "", "", "Agadir", "F2", "", "Année de naissance seule"],
        [6, "Mme", "AIT OUAHMANE", "Aïcha", "أيت واحمان", "عائشة", "15-08-1962", "Tiznit", "JB100106", "+212 6 00 00 01 06", "CD1000106", "31/12/2031", "Agadir", "F2", "Epouse", ""],
        [7, "M.", "TAZI", "Omar", "التازي", "عمر", "3 mars 1979", "Casablanca", "BK100107", "0600000107 / 0500000107", "EF1000107", dt.date(2027, 6, 30), "Casablanca", "", "", ""],
        [8, "Mlle", "BENNANI", "Khadija", "بناني", "خديجة", dt.date(1994, 12, 5), "Rabat", "A100108", "0600000108", "", "", "Rabat", "", "", ""],
        [9, "M.", "AMRANI", "Hicham", "العمراني", "هشام", "31/02/1980", "Tanger", "K100109", "0600000109", "", "", "Tanger", "", "", "Date impossible"],
        [10, "Mme", "", "Naima", "", "نعيمة", dt.date(1975, 4, 18), "Oujda", "F100110", "0600000110", "", "", "Oujda", "", "", "Nom manquant"],
        [11, "M.", "CHRAIBI", "Mehdi", "الشرايبي", "المهدي", dt.date(1988, 10, 22), "Marrakech", "EE100111", "600000111", "GH1000111", dt.date(2032, 2, 14), "Marrakech", "", "", ""],
    ]
    for row in rows:
        ws.append(row)
    for line in ws.iter_rows(min_row=4):
        for cell in line:
            if isinstance(cell.value, dt.date):
                cell.number_format = "DD/MM/YYYY"
    notes = wb.create_sheet("Notes")
    notes.append(["Mis à jour par le comptoir"])
    archive = wb.create_sheet("Archive 2019")
    archive.append(["Nom", "Prénom"])
    archive.append(["ANCIEN", "Client"])
    archive.sheet_state = "hidden"
    wb.save(out("clients-agence.xlsx"))


def liste_omra_ar():
    """An Umrah list typed in Arabic, with dates written the ways people write them."""
    wb = xlsxwriter.Workbook(out("liste-omra-ar.xlsx"))
    ws = wb.add_worksheet("لائحة المعتمرين")
    ws.right_to_left()
    date_format = wb.add_format({"num_format": "yyyy-mm-dd"})
    ws.write_row(0, 0, ["الرقم", "الاسم العائلي", "الاسم الشخصي", "الجنس", "تاريخ الازدياد", "رقم البطاقة الوطنية", "الهاتف", "رقم جواز السفر", "تاريخ انتهاء الجواز", "الجنسية", "رقم الملف", "القرابة", "الغرفة"])
    rows = [
        [1, "الفاسي", "عبد الرحمان", "ذكر", "١٥/٠٨/١٩٦٠", "C200201", "٠٦٠٠٠٠٠٢٠١", "KL2000201", "2031-03-10", "مغربية", "1", "", "رباعية"],
        [2, "العلوي", "زينب", "أنثى", "12 يناير 1965", "C200202", "0600000202", "KL2000202", "٢٠٣٠/٠٦/٠١", "مغربية", "1", "الزوجة", "رباعية"],
        [3, "الفاسي", "إدريس", "ذكر", "٣ غشت ١٩٩٢", "C200203", "0600000203", "KL2000203", "20 دجنبر 2029", "مغربية", "1", "الابن", "رباعية"],
        [4, "الفاسي", "مريم", "أنثى", "1995-11-30", "C200204", "0600000204", "KL2000204", "2030-01-15", "مغربية", "1", "البنت", "رباعية"],
        [5, "السوسي", "الحسين", "ذكر", "7 يوليوز 1955", "J200205", "0600000205", "MN2000205", "2028-09-09", "مغربية", "2", "", "ثنائية"],
        [6, "السوسي", "رقية", "أنثى", "1 شتنبر 1959", "J200206", "0600000206", "MN2000206", "2028-09-09", "مغربية", "2", "الزوجة", "ثنائية"],
    ]
    for r, row in enumerate(rows, start=1):
        ws.write_row(r, 0, row)
    # One expiry held by Excel as a real date, the others typed as text.
    ws.write_datetime(1, 8, dt.datetime(2031, 3, 10), date_format)
    wb.close()


CONTACTS_FR = [
    ["Nom", "Prénom", "Sexe", "Né(e) le", "CIN", "GSM", "E-mail", "Adresse", "Ville", "Nationalité"],
    ["Aït Benhaddou", "Saïd", "H", "04/11/1983", "P300301", "06 00 00 03 01", "said.aitbenhaddou@example.com", "12, rue des Orangers", "Ouarzazate", "Marocaine"],
    ["Bénali", "Hélène", "F", "22/06/1990", "", "0033 6 00 00 03 02", "HELENE.BENALI@EXAMPLE.COM", "3 bis, avenue Hassan II", "Rabat", "Française"],
    ["Lamrani", "Zakaria", "M", "9/1/01", "BH300303", "0600000303", "pas d'email", "", "Casablanca", "Marocaine"],
    ["Ouazzani", "Leïla", "Femme", "1987-05-17", "G300304", "06.00.00.03.04", "", "Résidence Al Manar, n° 8", "Tétouan", "Maroc"],
]


def contacts_excel_fr():
    """What Excel in French saves as "CSV (séparateur : point-virgule)": windows-1252, semicolons, CRLF."""
    with open(out("contacts-excel-fr.csv"), "w", encoding="cp1252", newline="") as f:
        csv.writer(f, delimiter=";", lineterminator="\r\n").writerows(CONTACTS_FR)


CONTACTS_EN = [
    ["First name", "Last name", "Gender", "Date of birth", "Passport No", "Passport expiry", "Mobile", "Notes"],
    ["Karim", "Sebti", "Male", "1985-04-12", "QR4000401", "Mar 5, 2031", "+212600000401", "Travels with his mother, needs a ground-floor room"],
    ["Nadia", "Sebti", "Female", "12 April 1957", "QR4000402", "5 March 2031", "+212600000402", "Wheelchair at the airport"],
    ["Sami", "El Fassi", "Male", "December 1, 1999", "ST4000403", "2027-08-19", "+33600000403", "Line one\nline two"],
]


def contacts_utf8():
    """A CSV saved as UTF-8 with its mark, commas, and a note that runs over two lines."""
    with open(out("contacts-utf8.csv"), "w", encoding="utf-8-sig", newline="") as f:
        csv.writer(f, lineterminator="\n").writerows(CONTACTS_EN)


def liste_depart():
    """A departure's traveller list: one column for the whole name, the room and the file each person belongs to."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Omra Ramadan"
    ws.append(["N°", "Nom et prénom", "Sexe", "Date de naissance", "N° passeport", "Date d'expiration", "Téléphone", "Chambre", "Dossier", "Lien"])
    rows = [
        [1, "BERRADA Mohamed", "M", dt.date(1960, 1, 20), "UV5000501", dt.date(2031, 4, 1), "0600000501", "Double", "D1", ""],
        [2, "BERRADA Amina", "F", dt.date(1964, 5, 3), "UV5000502", dt.date(2031, 4, 1), "0600000502", "Double", "D1", "Épouse"],
        [3, "SQALLI HOUSSAINI Rachid", "M", dt.date(1972, 8, 11), "UV5000503", dt.date(2030, 10, 10), "0600000503", "Quadruple", "D2", ""],
        [4, "SQALLI HOUSSAINI Imane", "F", dt.date(1978, 2, 25), "UV5000504", dt.date(2030, 10, 10), "0600000504", "Quadruple", "D2", "Epouse"],
        [5, "SQALLI HOUSSAINI Adam", "M", dt.date(2008, 6, 14), "UV5000505", dt.date(2029, 7, 7), "", "Quadruple", "D2", "Fils"],
        [6, "SQALLI HOUSSAINI Lina", "F", dt.date(2011, 3, 9), "UV5000506", dt.date(2029, 7, 7), "", "Quadruple", "D2", "Fille"],
        [7, "KETTANI Abdellah", "M", dt.date(1950, 12, 31), "UV5000507", dt.date(2028, 2, 2), "0600000507", "Triple", "", ""],
    ]
    for row in rows:
        ws.append(row)
    for line in ws.iter_rows(min_row=2):
        for cell in line:
            if isinstance(cell.value, dt.date):
                cell.number_format = "DD/MM/YYYY"
    wb.save(out("liste-depart.xlsx"))


def with_libreoffice():
    """The same English list saved by LibreOffice as .xlsx, and as the old .xls the import refuses with a clear sentence."""
    work = tempfile.mkdtemp(prefix="voyage-fixtures-")
    try:
        source = os.path.join(work, "export-libreoffice.csv")
        with open(source, "w", encoding="utf-8", newline="") as f:
            csv.writer(f, lineterminator="\n").writerows(CONTACTS_EN)
        env = dict(os.environ, HOME=work)
        for target, name in (("xlsx", "export-libreoffice.xlsx"), ("xls", "ancien-excel.xls")):
            subprocess.run(["soffice", "--headless", "--infilter=CSV:44,34,76,1,,0,false,true", "--convert-to", target, "--outdir", work, source], check=True, env=env, stdout=subprocess.DEVNULL)
            shutil.copyfile(os.path.join(work, f"export-libreoffice.{target}"), out(name))
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    clients_agence()
    liste_omra_ar()
    contacts_excel_fr()
    contacts_utf8()
    liste_depart()
    with_libreoffice()
    print("written:", ", ".join(sorted(n for n in os.listdir(HERE) if not n.endswith(".py"))))
