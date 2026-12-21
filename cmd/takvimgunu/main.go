// Command takvimgunu, bugünün akademik takvimde verilen türden bir gün olup
// olmadığını "true" ya da "false" yazar. Zamanlanmış iş akışları geniş bir ay
// aralığında uyanır, bununla yalnız gerçekten gereken günlerde tarama yapar;
// böylece her yıl kayan tarihler için cron elle güncellenmez.
//
// Takvim okunamaz ya da içinde bu türden satır bulunmazsa "true" yazar: fazladan
// bir tarama, sessizce atlanan taramadan iyidir.
package main

import (
	"flag"
	"fmt"
	"os"
	"time"

	"itu-scraper/internal/freeze"
)

func main() {
	out := flag.String("out", "docs", "veri kök dizini")
	kind := flag.String("tur", "", "kayit | ekle-birak | program | not")
	date := flag.String("tarih", "", "bugün yerine denenecek an (RFC3339)")
	flag.Parse()

	now := time.Now()
	if *date != "" {
		t, err := time.Parse(time.RFC3339, *date)
		if err != nil {
			fmt.Fprintln(os.Stderr, "tarih:", err)
			os.Exit(2)
		}
		now = t
	}
	in, known, err := freeze.InWindow(*out, freeze.Kind(*kind), now)
	if err != nil {
		fmt.Fprintln(os.Stderr, "takvim:", err)
	} else if !known {
		fmt.Fprintf(os.Stderr, "takvimde %q türünden satır yok, tarama atlanmıyor\n", *kind)
	}
	fmt.Println(in || !known || err != nil)
}
